/** Target keyword: where and how often it's used, and whether its intent matches the page. */
import { classifySearchIntent } from '../intent';
import { type Fields, matchPlaces, seqAt, termMatcher, type TermMatcher } from '../placement';
import type { Sentence } from '../sentences';
import { stem } from '../text/porter2';
import type { Check, Intent, KeywordUse, PageIntent, PlacementId, TargetResult } from '../types';
import { countInto, pct1, plural, quote } from '../util';
import { checkMaker, stuffingStatus } from './check';

const INTENT_EXPECTATION: Record<Intent, string> = {
  transactional: 'to be able to buy, book or sign up',
  commercial: 'comparisons, reviews or recommendations',
  navigational: 'a specific site or page',
  informational: 'an explanation or guide'
};

export interface TargetContext {
  sentences: readonly Sentence[];
  totalWords: number;
  fields: Fields;
  pageIntent: PageIntent;
  /** The page's most repeated content word. */
  topWord: string;
}

const check = checkMaker('target');

interface PlaceSpec {
  detail: string;
  /** Shown when the place isn't available for this source. */
  na: string;
  /** Status when the keyword is missing (default poor). */
  noneStatus?: 'warning' | 'poor';
  noneFix: string;
}

/** Exact and variant uses of a term (same stems in the same order), with the variant forms found. */
function countUses(m: TermMatcher, sentences: readonly Sentence[]): { exact: number; variant: number; forms: Map<string, number> } {
  const n = m.exact.length;
  let exact = 0;
  let variant = 0;
  const forms = new Map<string, number>();
  for (const s of sentences) {
    if (s.toks.length < n) continue;
    const ws = s.toks.map((t) => t.w);
    const ss = ws.map(stem);
    for (let i = 0; i + n <= ws.length; i++) {
      if (!seqAt(ss, i, m.stems)) continue;
      if (seqAt(ws, i, m.exact)) {
        exact += 1;
      } else {
        variant += 1;
        countInto(forms, ws.slice(i, i + n).join(' '));
      }
    }
  }
  return { exact, variant, forms };
}

/** A secondary keyword: its uses and placements, without checks or a score. */
export function keywordUse(term: string, ctx: Pick<TargetContext, 'sentences' | 'totalWords' | 'fields'>): KeywordUse | null {
  const m = termMatcher(term);
  if (!m) return null;
  const { exact, variant } = countUses(m, ctx.sentences);
  const uses = exact + variant;
  return { term, uses, exact, variant, density: (uses / ctx.totalWords) * 100, placements: matchPlaces(m, ctx.fields) };
}

export function analyseTarget(target: string, ctx: TargetContext): TargetResult | null {
  const m = termMatcher(target);
  if (!m) return null;

  const { exact, variant, forms } = countUses(m, ctx.sentences);
  const uses = exact + variant;
  const density = (uses / ctx.totalWords) * 100;
  const placements = matchPlaces(m, ctx.fields);
  const intentInfo = classifySearchIntent(target);

  const q = quote(target, 50);
  const f = ctx.fields;
  const pageLacks: Partial<Record<PlacementId, boolean>> = { title: f.title === '', meta: f.meta === '', h1: f.h1 === '' };
  const place = (id: PlacementId, label: string, weight: number, o: PlaceSpec): Check => {
    const r = placements[id];
    if (r === 'na') return check({ id, label, status: 'na', value: 'Not available', detail: o.na });
    if (pageLacks[id]) {
      return check({ id, label, status: 'info', value: 'Page has none', detail: `${o.detail} The page doesn’t have one yet; see the on-page checks.` });
    }
    if (r === 'exact' || r === 'variant') return check({ id, label, status: 'good', value: r === 'exact' ? 'Exact match' : 'Variant', detail: o.detail, weight });
    if (r === 'partial') {
      return check({
        id, label, status: 'warning', value: 'Words present, not as a phrase', detail: o.detail, weight,
        fix: `The ${label.toLowerCase()} contains the words of ${q} but not the phrase. Consider using it as written.`
      });
    }
    return check({ id, label, status: o.noneStatus || 'poor', value: 'Missing', detail: o.detail, fix: o.noneFix, weight });
  };

  const checks: Check[] = [
    place('title', 'Title', 4, {
      detail: 'The title tag is the strongest on-page signal of what a page is about.',
      na: 'No title is available for this source.',
      noneFix: `Add ${q} to the title tag${f.title ? ` (currently ${quote(f.title as string, 60)})` : ''}, ideally near the start.`
    }),
    place('h1', 'H1', 3, {
      detail: 'The main heading readers see first.',
      na: 'No H1 is available for this source.',
      noneFix: `Use ${q} in the H1${Array.isArray(f.h1) && f.h1.length ? ` (currently ${quote(f.h1[0], 60)})` : ''}.`
    }),
    place('intro', 'First 100 words', 2, {
      detail: 'Mentioning the topic early confirms to readers that they’re in the right place.',
      na: 'No paragraph text found.',
      noneStatus: 'warning',
      noneFix: `${q} doesn’t appear in the first 100 words. Mention it early so readers know they’re in the right place.`
    }),
    place('meta', 'Meta description', 2, {
      detail: 'Search engines bold words that match the search in the snippet, which helps it stand out.',
      na: 'The meta description isn’t available for this source.',
      noneStatus: 'warning',
      noneFix: `Include ${q} in the meta description; words matching the search are shown in bold in results.`
    }),
    place('url', 'URL', 1, {
      detail: 'Descriptive URLs help a little with relevance and click-through.',
      na: 'No URL for pasted content.',
      noneStatus: 'warning',
      noneFix: `${q} isn’t in the URL. Descriptive URLs help a little, but only change an existing URL if you redirect the old one.`
    }),
    place('subheadings', 'Subheadings', 1, {
      detail: 'Using the keyword or a close variant in a subheading reinforces the page’s structure.',
      na: 'The content has no subheadings.',
      noneStatus: 'warning',
      noneFix: `None of the ${plural((f.subheadings || []).length, 'subheading')} mention ${q}. Using it, or a close variant, in one helps signal the page’s structure.`
    }),
    place('alt', 'Image alt text', 1, {
      detail: 'Alt text describes images; it should mention the keyword only where the image actually shows it.',
      na: 'No images on the page.',
      noneStatus: 'warning',
      noneFix: `No image alt text mentions ${q}. Where an image genuinely shows it, say so in the alt text.`
    })
  ];

  const usesBase = { id: 'body', label: 'Use in content', weight: 3, detail: 'Exact and variant uses (e.g. singular or plural forms) in the main content.' };
  if (uses >= 2) {
    checks.push(check({ ...usesBase, status: 'good', value: plural(uses, 'use') }));
  } else if (uses === 1) {
    checks.push(check({
      ...usesBase, status: 'warning', value: '1 use',
      fix: `${q} appears only once in the content. Use it and natural variants where relevant so the topic is clear.`
    }));
  } else {
    checks.push(check({
      ...usesBase, status: 'poor', value: 'Not used',
      fix: `${q} doesn’t appear in the main content. If this is the page’s topic, use it where it fits naturally.`
    }));
  }

  const sameAsTopWord = m.exact.length === 1 && m.exact[0] === ctx.topWord;
  if (uses && !sameAsTopWord) {
    checks.push(check({
      id: 'density', label: 'Keyword repetition', status: stuffingStatus(density), value: pct1(density), weight: 2,
      detail: 'Share of all words taken by the keyword. Not a ranking factor; this only flags unusually heavy repetition.',
      fix: `${q} makes up ${pct1(density)} of all words, which is unusually high. Vary the wording where it reads naturally.`
    }));
  } else {
    checks.push(check({
      id: 'density', label: 'Keyword repetition',
      status: sameAsTopWord ? 'info' : 'na',
      value: sameAsTopWord ? pct1(density) : '—',
      detail: sameAsTopWord ? 'This is also the page’s most repeated word; see Keyword repetition in the content checks.' : 'Share of all words taken by the keyword.'
    }));
  }

  const intentBase = { id: 'intent', label: 'Search intent match', weight: 1, detail: 'Compares the kind of search the keyword suggests with what the page offers.' };
  const pageIntent = ctx.pageIntent;
  if (!intentInfo.signals.length || pageIntent.intent === 'unclear') {
    checks.push(check({ ...intentBase, status: 'info', value: 'No clear signal in the keyword' }));
  } else if (intentInfo.intent === pageIntent.intent) {
    checks.push(check({ ...intentBase, status: 'good', value: `Both ${intentInfo.intent}` }));
  } else {
    checks.push(check({
      ...intentBase, status: 'warning', value: `${intentInfo.intent} keyword, ${pageIntent.intent} page`,
      fix: `${q} suggests a ${intentInfo.intent} search (“${intentInfo.signals[0]}”), but the page reads as ${pageIntent.intent}. People searching for it probably expect ${INTENT_EXPECTATION[intentInfo.intent]}.`
    }));
  }

  return {
    term: target,
    uses,
    exact,
    variant,
    variants: Array.from(forms.entries()).sort((a, b) => b[1] - a[1]).map(([form]) => form),
    density,
    intent: intentInfo.signals.length ? intentInfo.intent : null,
    intentSignals: intentInfo.signals,
    placements,
    checks
  };
}
