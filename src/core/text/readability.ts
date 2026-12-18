/** Readability (Flesch) and lexical variety (MATTR). */
import type { ReadingLevel } from '../types';
import type { Token } from './tokens';

export const LONG_SENTENCE_WORDS = 25;
/** Average silent reading speed for non-fiction (Brysbaert, 2019). */
export const READING_WPM = 238;

const syllableCache = new Map<string, number>();

export function countSyllables(word: string): number {
  let n = syllableCache.get(word);
  if (n === undefined) {
    n = countSyllablesUncached(word);
    if (syllableCache.size > 200000) syllableCache.clear();
    syllableCache.set(word, n);
  }
  return n;
}

function countSyllablesUncached(word: string): number {
  const parts = String(word).split('-');
  if (parts.length > 1) return parts.reduce((sum, p) => sum + countSyllablesUncached(p), 0);
  const w = word.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z]/g, '');
  if (w.length <= 3) return 1;
  const clean = w.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '').replace(/^y/, '');
  const matches = clean.match(/[aeiouy]{1,2}/g);
  return matches ? matches.length : 1;
}

function readingLevelLabel(score: number): string {
  if (score >= 90) return 'Very Easy';
  if (score >= 80) return 'Easy';
  if (score >= 70) return 'Fairly Easy';
  if (score >= 60) return 'Standard';
  if (score >= 50) return 'Fairly Difficult';
  if (score >= 30) return 'Difficult';
  return 'Very Difficult';
}

/**
 * Flesch Reading Ease and Flesch–Kincaid grade over prose sentences;
 * headings and table cells are excluded (unless there is no prose at all).
 */
export function analyzeReadingLevel(sentences: { toks: readonly Token[]; prose: boolean }[]): ReadingLevel {
  const set = readableSet(sentences);
  let words = 0;
  let syllables = 0;
  let longSentences = 0;
  for (const s of set) {
    words += s.toks.length;
    if (s.toks.length > LONG_SENTENCE_WORDS) longSentences += 1;
    for (const t of s.toks) syllables += countSyllables(t.w);
  }
  if (!set.length || !words) {
    return { score: 0, level: 'N/A', grade: 0, sentences: 0, avgSentenceLength: 0, longSentences: 0, syllablesPerWord: 0 };
  }
  const wps = words / set.length;
  const spw = syllables / words;
  const score = Math.max(0, Math.min(100, Math.round(206.835 - 1.015 * wps - 84.6 * spw)));
  const grade = Math.max(0, 0.39 * wps + 11.8 * spw - 15.59);
  return {
    score,
    level: readingLevelLabel(score),
    grade: Math.round(grade * 10) / 10,
    sentences: set.length,
    avgSentenceLength: Math.round(wps * 10) / 10,
    longSentences,
    syllablesPerWord: Math.round(spw * 100) / 100
  };
}

/** The sentences readability counts: prose, or every sentence when there's no prose. */
function readableSet<S extends { toks: readonly Token[]; prose: boolean }>(sentences: readonly S[]): S[] {
  const prose = sentences.filter((s) => s.prose && s.toks.length);
  return prose.length ? prose : sentences.filter((s) => s.toks.length);
}

/** The longest sentences over LONG_SENTENCE_WORDS, longest first (earlier first on a tie). */
export function longestSentences<S extends { toks: readonly Token[]; prose: boolean }>(sentences: readonly S[], limit = 5): S[] {
  return readableSet(sentences)
    .map((s, i) => ({ s, i }))
    .filter(({ s }) => s.toks.length > LONG_SENTENCE_WORDS)
    .sort((a, b) => b.s.toks.length - a.s.toks.length || a.i - b.i)
    .slice(0, limit)
    .map(({ s }) => s);
}

/**
 * Moving-average type–token ratio: the share of distinct words in each window
 * of `size` tokens, averaged. Unlike a plain ratio it doesn't fall with length.
 */
export function movingTTR(tokens: string[], size = 50): number {
  if (!tokens.length) return 0;
  if (tokens.length < size) return new Set(tokens).size / tokens.length;
  const counts = new Map<string, number>();
  let unique = 0;
  let sum = 0;
  for (let i = 0; i < tokens.length; i++) {
    const c = (counts.get(tokens[i]) || 0) + 1;
    counts.set(tokens[i], c);
    if (c === 1) unique += 1;
    if (i >= size) {
      const old = tokens[i - size];
      const oc = (counts.get(old) as number) - 1;
      counts.set(old, oc);
      if (oc === 0) unique -= 1;
    }
    if (i >= size - 1) sum += unique / size;
  }
  return sum / (tokens.length - size + 1);
}
