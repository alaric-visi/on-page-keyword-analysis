/** Where terms appear in the page's key places: title, meta description, URL, headings, intro, alt text. */
import { stem } from './text/porter2';
import { tokensOf, wordsOf } from './text/tokens';
import type { Block, MatchResult, PageData, Placement, PlacementColumn, PlacementId, PlacementKind, SerpPreview, Source, Term } from './types';
import { decodeOr, safeUrl } from './util';

export const PLACEMENT_COLUMNS: readonly PlacementColumn[] = [
  { id: 'title', label: 'Title' },
  { id: 'meta', label: 'Meta description' },
  { id: 'url', label: 'URL' },
  { id: 'h1', label: 'H1' },
  { id: 'subheadings', label: 'Subheadings' },
  { id: 'intro', label: 'First 100 words' },
  { id: 'alt', label: 'Image alt text' }
];

const MATCH_RANK: Record<Exclude<MatchResult, 'na'>, number> = { exact: 3, variant: 2, partial: 1, none: 0 };

/** Whether `seq` occurs in `arr` starting at index i. */
export function seqAt<T>(arr: readonly T[], i: number, seq: readonly T[]): boolean {
  for (let k = 0; k < seq.length; k++) if (arr[i + k] !== seq[k]) return false;
  return true;
}

function seqIn<T>(arr: readonly T[], seq: readonly T[]): boolean {
  for (let i = 0; i + seq.length <= arr.length; i++) if (seqAt(arr, i, seq)) return true;
  return false;
}

export interface TermMatcher {
  /** The term's words. */
  exact: string[];
  stems: string[];
  /** Stems of the term's content words. */
  content: string[];
}

export function termMatcher(term: string): TermMatcher | null {
  const toks = tokensOf(term);
  if (!toks.length) return null;
  const exact = toks.map((t) => t.w);
  return {
    exact,
    stems: exact.map(stem),
    content: toks.filter((t) => !t.stop && !t.num).map((t) => stem(t.w))
  };
}

/** 'exact' | 'variant' (same stems, e.g. plural) | 'partial' (all words, not as a phrase) | 'none' */
function matchText(m: TermMatcher, text: string): Exclude<MatchResult, 'na'> {
  const words = wordsOf(text);
  if (!words.length) return 'none';
  if (seqIn(words, m.exact)) return 'exact';
  const stems = words.map(stem);
  if (seqIn(stems, m.stems)) return 'variant';
  if (m.content.length > 1) {
    const set = new Set(stems);
    if (m.content.every((s) => set.has(s))) return 'partial';
  }
  return 'none';
}

/**
 * A place's text: null when it isn't available for this source, '' when the
 * page lacks it, or several texts (e.g. all subheadings).
 */
export type Field = string | string[] | null;
export type Fields = Record<PlacementId, Field>;

/** null → 'na' (not available); arrays take the best match; [] → 'na'. */
function matchField(m: TermMatcher, field: Field): MatchResult {
  if (field === null || field === undefined) return 'na';
  if (Array.isArray(field)) {
    if (!field.length) return 'na';
    let best: Exclude<MatchResult, 'na'> = 'none';
    for (const f of field) {
      const r = matchText(m, f);
      if (MATCH_RANK[r] > MATCH_RANK[best]) best = r;
      if (best === 'exact') break;
    }
    return best;
  }
  return matchText(m, field);
}

/** Best match per place. */
export function matchPlaces(m: TermMatcher, fields: Fields): Record<PlacementId, MatchResult> {
  const out = {} as Record<PlacementId, MatchResult>;
  for (const c of PLACEMENT_COLUMNS) out[c.id] = matchField(m, fields[c.id]);
  return out;
}

/** The source's page data when it includes the <head>, for the fields that come from there. */
const pageWithHead = (source: Source): PageData | null => (source.page?.headAvailable ? source.page : null);

/** The first `limit` words of the paragraphs and lists. */
function introWords(blocks: readonly Block[], limit: number): string[] {
  const words: string[] = [];
  for (const b of blocks) {
    if (b.type === 'para' || b.type === 'list') words.push(...wordsOf(b.text).slice(0, limit - words.length));
    if (words.length >= limit) break;
  }
  return words;
}

export function placementFields(source: Source, blocks: readonly Block[]): Fields {
  const page = source.page || null;
  const head = pageWithHead(source);
  const headings = blocks.filter((b) => b.type === 'heading');
  const intro = introWords(blocks, 100);
  const u = source.url ? safeUrl(source.url) : null;
  const url = u ? decodeOr(u.pathname).replace(/[/_\-.+~]+/g, ' ').trim() : null;
  const h1Blocks = headings.filter((h) => h.level === 1).map((h) => h.text);
  let h1: Field = null;
  if (page) h1 = page.h1.length ? page.h1 : '';
  else if (h1Blocks.length) h1 = h1Blocks;
  let alt: Field = null;
  if (page && page.images.total) alt = page.images.alts.length ? page.images.alts : '';
  return {
    title: head ? head.title.text : source.title || null,
    meta: head ? head.metaDescription.text : null,
    url,
    h1,
    subheadings: headings.filter((h) => h.level !== 1).map((h) => h.text),
    intro: intro.length ? intro.join(' ') : null,
    alt
  };
}

type PreparedFields = Record<PlacementId, { words: string[]; stems: string[] }[] | null>;

/** Tokenise placement fields once so many terms can be matched cheaply. */
function prepareFields(fields: Fields): PreparedFields {
  const prep = {} as PreparedFields;
  for (const c of PLACEMENT_COLUMNS) {
    const f = fields[c.id];
    if (f === null || f === undefined) {
      prep[c.id] = null;
      continue;
    }
    prep[c.id] = (Array.isArray(f) ? f : [f]).map((text) => {
      const words = wordsOf(text);
      return { words, stems: words.map(stem) };
    });
  }
  return prep;
}

/** Set each term's `places`: the places where it appears as an exact or variant match. */
export function attachPlaces(terms: Term[], fields: Fields): void {
  const prepared = prepareFields(fields);
  for (const t of terms) {
    const m = termMatcher(t.word);
    t.places = !m ? [] : PLACEMENT_COLUMNS
      .filter((c) => prepared[c.id]?.some((it) => seqIn(it.words, m.exact) || seqIn(it.stems, m.stems)))
      .map((c) => c.id);
  }
}

const KEYWORD_ROWS = 5;

/** Placement matrix: the target and secondary keywords (if any), then the top keywords; one row per distinct term. */
export function buildPlacement(fields: Fields, terms: readonly Term[], target: string, secondary: readonly string[] = []): Placement {
  const rows: Placement['rows'] = [];
  const seen = new Set<string>();
  const addRow = (term: string, kind: PlacementKind): boolean => {
    const m = termMatcher(term);
    if (!m || seen.has(m.exact.join(' '))) return false;
    seen.add(m.exact.join(' '));
    rows.push({ term, kind, cells: matchPlaces(m, fields) });
    return true;
  };
  if (target) addRow(target, 'target');
  for (const term of secondary) addRow(term, 'secondary');
  let keywords = 0;
  for (const t of terms) {
    if (keywords >= KEYWORD_ROWS) break;
    if (addRow(t.word, 'keyword')) keywords += 1;
  }
  return { columns: PLACEMENT_COLUMNS, rows };
}

/** How the page might look in search results. */
export function serpPreview(source: Source, blocks: readonly Block[]): SerpPreview {
  const head = pageWithHead(source);
  const firstPara = blocks.find((b) => b.type === 'para' && b.text.length > 40);
  const u = source.url ? safeUrl(source.url) : null;
  const displayUrl = u ? [u.hostname].concat(u.pathname.split('/').filter(Boolean).map(decodeOr)).join(' › ') : '';
  return {
    title: head ? head.title.text : source.title || '',
    description: head ? head.metaDescription.text : '',
    fallbackSnippet: firstPara ? firstPara.text.slice(0, 200) : '',
    displayUrl,
    headAvailable: !!head
  };
}
