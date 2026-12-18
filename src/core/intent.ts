/** Search intent: for single keywords (word lists) and for whole pages (page-level evidence). */
import type { Block, Intent, PageData, PageIntent } from './types';
import { safeUrl } from './util';

const INTENT_PATTERNS: Record<Intent, string[]> = {
  transactional: [
    'buy', 'purchase', 'order', 'shop', 'price', 'cheap', 'discount', 'deal', 'coupon',
    'sale', 'cost', 'pricing', 'subscription', 'checkout', 'cart', 'payment', 'shipping',
    'download', 'get', 'free', 'trial', 'demo', 'quote', 'book', 'reserve', 'hire'
  ],
  commercial: [
    'best', 'top', 'review', 'reviews', 'compare', 'comparison', 'vs', 'versus',
    'alternative', 'alternatives', 'recommended', 'rating', 'ratings', 'ranked',
    'affordable', 'premium', 'professional', 'enterprise', 'features', 'benefits'
  ],
  navigational: [
    'login', 'sign in', 'signup', 'register', 'account', 'dashboard', 'portal',
    'official', 'website', 'homepage', 'contact', 'support', 'help', 'faq',
    'about', 'location', 'address', 'phone', 'email', 'hours'
  ],
  informational: [
    'what', 'how', 'why', 'when', 'where', 'who', 'which', 'guide', 'tutorial',
    'learn', 'understand', 'explain', 'definition', 'meaning', 'example', 'examples',
    'tips', 'ideas', 'ways', 'steps', 'process', 'method', 'technique', 'strategy'
  ]
};

export interface KeywordIntent {
  intent: Intent;
  confidence: number;
  /** Words from INTENT_PATTERNS found in the keyword; empty when there's no signal. */
  signals: string[];
}

/** Intent suggested by a keyword's own words (whole-word matching). */
export function classifySearchIntent(keyword: string): KeywordIntent {
  const words = String(keyword).toLowerCase().split(/[\s-]+/).filter(Boolean);
  const padded = ` ${words.join(' ')} `;
  const scores = {} as Record<Intent, { score: number; signals: string[] }>;
  for (const [intent, patterns] of Object.entries(INTENT_PATTERNS) as [Intent, string[]][]) {
    scores[intent] = { score: 0, signals: [] };
    for (const pat of patterns) {
      const hit = pat.indexOf(' ') !== -1 ? padded.indexOf(` ${pat} `) !== -1 : words.indexOf(pat) !== -1;
      if (hit) {
        scores[intent].score += 1;
        scores[intent].signals.push(pat);
      }
    }
  }
  let maxIntent: Intent = 'informational';
  let maxScore = 0;
  for (const [intent, data] of Object.entries(scores) as [Intent, { score: number }][]) {
    if (data.score > maxScore) {
      maxScore = data.score;
      maxIntent = intent;
    }
  }
  const total = Object.values(scores).reduce((sum, d) => sum + d.score, 0);
  const confidence = total > 0 ? maxScore / total : 0.35;
  return {
    intent: maxIntent,
    confidence: Math.max(0.3, Math.min(1, confidence)),
    signals: scores[maxIntent].signals
  };
}

// --- Page-level intent -------------------------------------------------------------

const QUESTION_HEADING = /^(what|how|why|when|where|who|which|can|could|does|do|did|is|are|should|will)\b/i;
const INFO_TITLE = /\b(guide|tutorial|how to|tips|steps|explained|overview|introduction|history|definition|what is|what are|examples?)\b/i;
const COMMERCIAL_TITLE = /\b(best|top \d+|top-rated|vs\.?|versus|reviews?|compared|comparison|alternatives?|buyer'?s guide)\b/i;
const COMMERCIAL_HEADING = /\b(pros|cons|verdict|our pick|ratings?|winner|runner-up|how we tested)\b/i;
const TRANSACTIONAL_CTA = /\b(add to (cart|basket|bag)|buy now|buy it now|checkout|book now|order now|shop now|get a quote|request a quote|free trial|subscribe now|pre-?order)\b/i;
const NAV_TITLE = /\b(log ?in|sign ?in|contact us|about us|my account)\b/i;
const NAV_PATH = /\/(about|about-us|contact|contact-us|login|log-in|signin|sign-in|account|my-account|support)\/?$/i;
const PRICE_RE = /(?:[£$€¥]\s?\d[\d,]*(?:\.\d{1,2})?|\b\d[\d,]*(?:\.\d{2})?\s?(?:USD|GBP|EUR)\b)/g;
const SCHEMA_INTENT: Record<Intent, string[]> = {
  informational: ['Article', 'NewsArticle', 'BlogPosting', 'TechArticle', 'ScholarlyArticle', 'HowTo', 'FAQPage', 'QAPage', 'Recipe', 'Course', 'DefinedTerm'],
  commercial: ['Review', 'AggregateRating', 'ItemList'],
  transactional: ['Product', 'ProductGroup', 'Offer', 'AggregateOffer'],
  navigational: ['Organization', 'LocalBusiness', 'ContactPage', 'AboutPage', 'ProfilePage', 'WebSite']
};
/** Tie-break order when two intents score the same. */
const INTENT_PREFERENCE: Intent[] = ['transactional', 'commercial', 'navigational', 'informational'];

export interface PageIntentContext {
  page: PageData | null;
  blocks: Block[];
  url: string | null;
  title: string;
  contentWords: number;
  text: string;
}

/**
 * What kind of search the page as a whole serves, from page-level evidence:
 * schema types, calls to action, prices, title/heading wording and URL.
 */
export function classifyPageIntent(ctx: PageIntentContext): PageIntent {
  const score: Record<Intent, number> = { informational: 0, commercial: 0, transactional: 0, navigational: 0 };
  const evidence: Record<Intent, string[]> = { informational: [], commercial: [], transactional: [], navigational: [] };
  const add = (intent: Intent, points: number, why: string) => {
    score[intent] += points;
    evidence[intent].push(why);
  };
  const page = ctx.page;
  const headings = ctx.blocks.filter((b) => b.type === 'heading');
  const h1s = page ? page.h1 : headings.filter((h) => h.level === 1).map((h) => h.text);
  const main = [ctx.title || ''].concat(h1s).filter(Boolean).join(' | ');
  const sub = headings.filter((h) => h.level !== 1).map((h) => h.text);

  if (page) {
    let specificSchema = false;
    for (const intent of ['informational', 'commercial', 'transactional'] as const) {
      const hit = page.schema.types.filter((t) => SCHEMA_INTENT[intent].indexOf(t) !== -1);
      if (hit.length) {
        add(intent, intent === 'transactional' ? 3 : 2, `${hit.join(', ')} schema`);
        specificSchema = true;
      }
    }
    const nav = page.schema.types.filter((t) => SCHEMA_INTENT.navigational.indexOf(t) !== -1);
    if (nav.length && !specificSchema) add('navigational', 1, `${nav.join(', ')} schema`);
    if (page.hasPasswordField) add('navigational', 3, 'a password field');
    const cta = page.ctaTexts.find((t) => TRANSACTIONAL_CTA.test(t));
    if (cta) add('transactional', 2, `a “${cta.slice(0, 30)}” button`);
  }
  if (ctx.url) {
    const u = safeUrl(ctx.url);
    if (u && (u.pathname === '/' || u.pathname === '')) add('navigational', 2, 'homepage URL');
    else if (u && NAV_PATH.test(u.pathname)) add('navigational', 2, `${u.pathname} URL`);
  }
  const commercialTitle = main.match(COMMERCIAL_TITLE);
  if (commercialTitle) add('commercial', 3, `title or H1 contains “${commercialTitle[0]}”`);
  const infoTitle = main.match(INFO_TITLE);
  if (infoTitle) add('informational', 2, `title or H1 contains “${infoTitle[0]}”`);
  const navTitle = main.match(NAV_TITLE);
  if (navTitle) add('navigational', 1, `title or H1 contains “${navTitle[0]}”`);

  const questions = sub.filter((h) => QUESTION_HEADING.test(h) || /\?$/.test(h)).length;
  if (questions) add('informational', Math.min(3, questions), `${questions} question-style heading${questions === 1 ? '' : 's'}`);
  const reviewHeads = sub.filter((h) => COMMERCIAL_HEADING.test(h)).length;
  if (reviewHeads) add('commercial', Math.min(2, reviewHeads), `${reviewHeads} review-style heading${reviewHeads === 1 ? '' : 's'}`);
  const prices = (String(ctx.text || '').match(PRICE_RE) || []).length;
  if (prices >= 3) add('transactional', 2, `${prices} prices mentioned`);
  if (ctx.contentWords > 800) add('informational', 1, 'long-form content');

  let best: Intent = 'informational';
  let bestScore = 0;
  for (const intent of INTENT_PREFERENCE) {
    if (score[intent] > bestScore) {
      best = intent;
      bestScore = score[intent];
    }
  }
  const total = Object.values(score).reduce((a, b) => a + b, 0);
  if (!bestScore) {
    return ctx.contentWords >= 300
      ? { intent: 'informational', confidence: 0.4, evidence: ['text with no commercial, transactional or navigational signals'], scores: score }
      : { intent: 'unclear', confidence: 0, evidence: [], scores: score };
  }
  return {
    intent: best,
    confidence: Math.round((bestScore / total) * 100) / 100,
    evidence: evidence[best].slice(0, 4),
    scores: score
  };
}
