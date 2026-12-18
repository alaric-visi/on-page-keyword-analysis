/** Keyword in context: the sentences where a term is used, with highlight ranges. */
import { seqAt, termMatcher, type TermMatcher } from './placement';
import { sentencesOf } from './sentences';
import { stem } from './text/porter2';
import { wordsOf } from './text/tokens';
import type { ConcordanceResult, Snippet, Source } from './types';

export interface ConcordanceOptions {
  /** Also match other forms with the same stems (default false). */
  stem?: boolean;
  /** Most snippets to return (default 10). Totals count every use. */
  limit?: number;
  /** Other exact strings that refer to the term, e.g. a surname. */
  also?: string[];
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** A tokenised word as a pattern that also matches typographic apostrophes and hyphens. */
const wordPattern = (w: string) => escapeRe(w).replace(/'/g, "['’ʼ]").replace(/-/g, '[-‐‑]');

/** Keep long sentences readable: a window around the first highlight. */
function trimSnippet(text: string, marks: [number, number][], max = 260): Snippet {
  if (text.length <= max || !marks.length) return { text, marks };
  let start = Math.max(0, marks[0][0] - 100);
  let end = Math.min(text.length, start + max);
  if (start > 0) {
    const space = text.indexOf(' ', start);
    if (space !== -1 && space < marks[0][0]) start = space + 1;
  }
  if (end < text.length) {
    const space = text.lastIndexOf(' ', end);
    if (space > marks[0][1]) end = space;
  }
  const prefix = start > 0 ? '… ' : '';
  const shift = prefix.length - start;
  return {
    text: `${prefix}${text.slice(start, end)}${end < text.length ? ' …' : ''}`,
    marks: marks.filter(([a, b]) => a >= start && b <= end).map(([a, b]): [number, number] => [a + shift, b + shift])
  };
}

interface TermPattern {
  m: TermMatcher;
  alternatives: TermMatcher[];
  stem: boolean;
}

function termPattern(term: string, opts: Pick<ConcordanceOptions, 'stem' | 'also'>): TermPattern | null {
  const m = termMatcher(term);
  if (!m) return null;
  return { m, alternatives: (opts.also || []).map(termMatcher).filter((a): a is TermMatcher => a !== null), stem: !!opts.stem };
}

/** Highlight ranges for the term in one sentence (given its words); null when the sentence doesn't use it. */
function sentenceMarks(text: string, ws: readonly string[], p: TermPattern): [number, number][] | null {
  const { m, alternatives } = p;
  const n = m.exact.length;
  const ss = p.stem ? ws.map(stem) : null;
  const found = new Set<string>();
  for (let i = 0; i + n <= ws.length; i++) {
    if (seqAt(ws, i, m.exact) || (ss && seqAt(ss, i, m.stems))) found.add(ws.slice(i, i + n).join(' '));
  }
  for (const alt of alternatives) {
    for (let i = 0; i + alt.exact.length <= ws.length; i++) {
      if (seqAt(ws, i, alt.exact)) found.add(alt.exact.join(' '));
    }
  }
  if (!found.size) return null;
  const alternation = Array.from(found).map((f) => f.split(' ').map(wordPattern).join('[^\\p{L}\\p{N}]+')).join('|');
  const re = new RegExp(`(?<![\\p{L}\\p{N}])(?:${alternation})(?![\\p{L}\\p{N}])`, 'giu');
  const marks: [number, number][] = [];
  for (const hit of text.matchAll(re)) marks.push([hit.index as number, (hit.index as number) + hit[0].length]);
  return marks;
}

/** Where a term is used in a piece of text, as highlight ranges (matched the same way as the concordance). */
export function markTerm(text: string, term: string, opts: Pick<ConcordanceOptions, 'stem' | 'also'> = {}): [number, number][] {
  const p = termPattern(term, opts);
  return p ? sentenceMarks(text, wordsOf(text), p) ?? [] : [];
}

export function concordance(source: Source | null, term: string, opts: ConcordanceOptions = {}): ConcordanceResult {
  const p = termPattern(term, opts);
  const empty: ConcordanceResult = { total: 0, sentences: 0, items: [] };
  if (!p || !source) return empty;
  const limit = opts.limit || 10;
  let total = 0;
  let sentenceCount = 0;
  const items: Snippet[] = [];
  for (const s of sentencesOf(source)) {
    if (s.toks.length < p.m.exact.length) continue;
    const marks = sentenceMarks(s.text, s.toks.map((t) => t.w), p);
    if (!marks) continue;
    sentenceCount += 1;
    total += Math.max(1, marks.length);
    if (items.length < limit) items.push(trimSnippet(s.text, marks));
  }
  return { total, sentences: sentenceCount, items };
}
