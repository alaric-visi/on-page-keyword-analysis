/** Target keyword: where and how often it's used, and whether its intent matches the page. */
import { classifySearchIntent, type KeywordIntent } from '../intent';
import { type Fields, matchPlaces, seqAt, termMatcher, type TermMatcher } from '../placement';
import type { Sentence } from '../sentences';
import { stem } from '../text/porter2';
import type { Check, Intent, KeywordUse, PageIntent, PlacementId, TargetResult } from '../types';
import { byCount, countInto, pct1, plural, quote } from '../util';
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

type UseContext = Pick<TargetContext, 'sentences' | 'totalWords' | 'fields'>;

/** A term's uses and placements, and the variant forms found. */
function measure(term: string, m: TermMatcher, ctx: UseContext): { use: KeywordUse; forms: Map<string, number> } {
  const { exact, variant, forms } = countUses(m, ctx.sentences);
  const uses = exact + variant;
  return { use: { term, uses, exact, variant, density: (uses / ctx.totalWords) * 100, placements: matchPlaces(m, ctx.fields) }, forms };
}

/** A secondary keyword: its uses and placements, without checks or a score. */
export function keywordUse(term: string, ctx: UseContext): KeywordUse | null {
  const m = termMatcher(term);
  return m && measure(term, m, ctx).use;
}

/** One check per place the keyword could appear. `q` is the keyword, quoted. */
function placementChecks(q: string, placements: KeywordUse['placements'], f: Fields): Check[] {
  const place = (id: PlacementId, label: string, weight: number, o: PlaceSpec): Check => {
    const base = { id, label, weight, detail: o.detail };
    const r = placements[id];
    if (r === 'na') return check({ ...base, status: 'na', value: 'Not available', detail: o.na });
    // An empty title, description or H1: the page lacks one, which the on-page checks cover
    if (f[id] === '' && (id === 'title' || id === 'meta' || id === 'h1')) {
      return check({ ...base, status: 'info', value: 'Page has none', detail: `${o.detail} The page doesn’t have one yet; see the on-page checks.` });
    }
    if (r === 'exact') return check({ ...base, status: 'good', value: 'Exact match' });
    if (r === 'variant') return check({ ...base, status: 'good', value: 'Variant' });
    if (r === 'partial') {
      return check({
        ...base, status: 'warning', value: 'Words present, not as a phrase',
        fix: `The ${label.toLowerCase()} contains the words of ${q} but not the phrase. Consider using it as written.`
      });
    }
    return check({ ...base, status: o.noneStatus || 'poor', value: 'Missing', fix: o.noneFix });
  };

  return [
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
}

function bodyCheck(q: string, uses: number): Check {
  const base = { id: 'body', label: 'Use in content', weight: 3, detail: 'Exact and variant uses (e.g. singular or plural forms) in the main content.' };
  if (uses >= 2) return check({ ...base, status: 'good', value: plural(uses, 'use') });
  if (uses === 1) {
    return check({
      ...base, status: 'warning', value: '1 use',
      fix: `${q} appears only once in the content. Use it and natural variants where relevant so the topic is clear.`
    });
  }
  return check({
    ...base, status: 'poor', value: 'Not used',
    fix: `${q} doesn’t appear in the main content. If this is the page’s topic, use it where it fits naturally.`
  });
}

function densityCheck(q: string, { uses, density }: KeywordUse, isTopWord: boolean): Check {
  const base = { id: 'density', label: 'Keyword repetition', weight: 2 };
  // The content checks already score the page's most repeated word
  if (isTopWord) {
    return check({ ...base, status: 'info', value: pct1(density), detail: 'This is also the page’s most repeated word; see Keyword repetition in the content checks.' });
  }
  if (!uses) return check({ ...base, status: 'na', value: '—', detail: 'Share of all words taken by the keyword.' });
  return check({
    ...base, status: stuffingStatus(density), value: pct1(density),
    detail: 'Share of all words taken by the keyword. Not a ranking factor; this only flags unusually heavy repetition.',
    fix: `${q} makes up ${pct1(density)} of all words, which is unusually high. Vary the wording where it reads naturally.`
  });
}

function intentCheck(q: string, keyword: KeywordIntent, page: PageIntent): Check {
  const base = { id: 'intent', label: 'Search intent match', weight: 1, detail: 'Compares the kind of search the keyword suggests with what the page offers.' };
  if (!keyword.signals.length || page.intent === 'unclear') return check({ ...base, status: 'info', value: 'No clear signal in the keyword' });
  if (keyword.intent === page.intent) return check({ ...base, status: 'good', value: `Both ${keyword.intent}` });
  return check({
    ...base, status: 'warning', value: `${keyword.intent} keyword, ${page.intent} page`,
    fix: `${q} suggests a ${keyword.intent} search (“${keyword.signals[0]}”), but the page reads as ${page.intent}. People searching for it probably expect ${INTENT_EXPECTATION[keyword.intent]}.`
  });
}

export function analyseTarget(target: string, ctx: TargetContext): TargetResult | null {
  const m = termMatcher(target);
  if (!m) return null;
  const { use, forms } = measure(target, m, ctx);
  const intent = classifySearchIntent(target);
  const q = quote(target, 50);
  const isTopWord = m.exact.length === 1 && m.exact[0] === ctx.topWord;
  return {
    ...use,
    variants: byCount(forms).map(([form]) => form),
    intent: intent.signals.length ? intent.intent : null,
    intentSignals: intent.signals,
    checks: [
      ...placementChecks(q, use.placements, ctx.fields),
      bodyCheck(q, use.uses),
      densityCheck(q, use, isTopWord),
      intentCheck(q, intent, ctx.pageIntent)
    ]
  };
}
