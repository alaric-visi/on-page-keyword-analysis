/** Term counting and ranking: keywords, repeated phrases, related terms, and where terms occur. */
import { idfOf } from './frequency';
import { classifySearchIntent } from './intent';
import type { Sentence } from './sentences';
import { stem } from './text/porter2';
import { STOP_WORDS, type Token } from './text/tokens';
import type { Options, Term } from './types';
import { countInto } from './util';

/** Content words must have at least this many characters in the scored (option-independent) metrics. */
const CANONICAL_MIN_WORD_LENGTH = 2;
/** Related terms: words within this many content words of a top keyword, in the same sentence. */
const LATENT_WINDOW = 5;
/** Slices of the text in a term's spread. */
export const SPREAD_BINS = 40;

/**
 * Counts terms by key and remembers which surface forms produced each key.
 * Allocation-light: plain counts, plus a per-key Map only when one key has
 * been produced by two different surface forms (i.e. when stemming).
 * Insertion order equals first occurrence, so a stable sort by count breaks
 * ties by position in the text.
 */
export class TermCounter {
  readonly counts = new Map<string, number>();
  private readonly firstSurface = new Map<string, string>();
  private readonly surfaces = new Map<string, Map<string, number>>();

  add(key: string, surface: string): void {
    const c = this.counts.get(key);
    if (c === undefined) {
      this.counts.set(key, 1);
      if (surface !== key) this.firstSurface.set(key, surface);
      return;
    }
    this.counts.set(key, c + 1);
    const m = this.surfaces.get(key);
    if (m) {
      m.set(surface, (m.get(surface) || 0) + 1);
      return;
    }
    const known = this.firstSurface.get(key) ?? key;
    if (surface !== known) this.surfaces.set(key, new Map([[known, c], [surface, 1]]));
  }

  count(key: string): number {
    return this.counts.get(key) || 0;
  }

  /** Surface forms of a key, most frequent first. */
  forms(key: string): string[] {
    const m = this.surfaces.get(key);
    if (!m) return [this.firstSurface.get(key) ?? key];
    return Array.from(m.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([form]) => form);
  }

  /** [key, count] pairs with count >= minCount, most frequent first. */
  ranked(minCount = 1): [string, number][] {
    const out: [string, number][] = [];
    this.counts.forEach((n, key) => {
      if (n >= minCount) out.push([key, n]);
    });
    return out.sort((a, b) => b[1] - a[1]);
  }
}

/** Dunning's log-likelihood (G²) for a 2×2 contingency table. */
function logLikelihood(a: number, b: number, c: number, d: number): number {
  const n = a + b + c + d;
  const term = (o: number, e: number) => (o > 0 && e > 0 ? o * Math.log(o / e) : 0);
  return 2 * (
    term(a, ((a + b) * (a + c)) / n) +
    term(b, ((a + b) * (b + d)) / n) +
    term(c, ((c + d) * (a + c)) / n) +
    term(d, ((c + d) * (b + d)) / n)
  );
}

// --- Counting ----------------------------------------------------------------------

/** A sentence with each token's counting key (null for numbers) under the current options. */
export interface KeyedSentence {
  toks: readonly Token[];
  keys: (string | null)[];
  /** Indexes of the tokens that can start or end a displayed phrase. */
  content: number[];
}

export interface TermCounts {
  sentences: KeyedSentence[];
  totalWords: number;
  uniqueWords: number;
  avgWordLength: number;
  /** Content words (unstemmed, independent of the display options) → uses. */
  canon: Map<string, number>;
  /** Content words in order, for word variety. */
  canonSeq: string[];
  contentWords: number;
  repeatedPhrases: number;
  words: TermCounter;
  phrases: { 2: TermCounter; 3: TermCounter };
}

/**
 * One pass over the sentences. Scored metrics use a canonical content-word
 * stream that doesn't depend on the display options (stop words, stemming,
 * minimum word length); the counters follow the options.
 */
export function countTerms(sentences: readonly Sentence[], options: Options): TermCounts {
  const { removeStopwords, stemWords, minWordLength } = options;
  const keyOf = stemWords ? stem : (w: string) => w;
  const displayEdge = (t: Token) => !t.num && !t.stop && t.len >= minWordLength;
  const canonEdge = (t: Token) => !t.num && !t.stop && t.len >= CANONICAL_MIN_WORD_LENGTH;

  let totalWords = 0;
  let lettersTotal = 0;
  let letterTokens = 0;
  const allWords = new Set<string>();
  const canon = new Map<string, number>();
  const canonSeq: string[] = [];
  const words = new TermCounter();
  const phrases = { 2: new TermCounter(), 3: new TermCounter() };
  // When the display options match the canonical ones, the phrase counters double as the canonical counts.
  const canonPhrases = !stemWords && minWordLength === CANONICAL_MIN_WORD_LENGTH ? null : new Map<string, number>();
  const keyed: KeyedSentence[] = [];

  for (const s of sentences) {
    const toks = s.toks;
    const keys = toks.map((t) => (t.num ? null : keyOf(t.w)));
    const content: number[] = [];
    for (let i = 0; i < toks.length; i++) {
      const t = toks[i];
      totalWords += 1;
      allWords.add(t.w);
      if (!t.num) {
        lettersTotal += t.len;
        letterTokens += 1;
      }
      if (canonEdge(t)) {
        countInto(canon, t.w);
        canonSeq.push(t.w);
      }
      if (!t.num && t.len >= minWordLength && (!removeStopwords || !t.stop)) words.add(keys[i] as string, t.w);
      if (displayEdge(t)) content.push(i);
    }
    for (let i = 0; i + 1 < toks.length; i++) {
      const a = toks[i];
      const b = toks[i + 1];
      const aDisplay = displayEdge(a);
      if (aDisplay && displayEdge(b)) phrases[2].add(`${keys[i]} ${keys[i + 1]}`, `${a.w} ${b.w}`);
      if (canonPhrases && canonEdge(a) && canonEdge(b)) countInto(canonPhrases, `${a.w} ${b.w}`);
      // Trigram: the inner word may be a stop word, but not a number
      if (i + 2 < toks.length && !b.num) {
        const c = toks[i + 2];
        if (aDisplay && displayEdge(c)) phrases[3].add(`${keys[i]} ${keys[i + 1]} ${keys[i + 2]}`, `${a.w} ${b.w} ${c.w}`);
        if (canonPhrases && canonEdge(a) && canonEdge(c)) countInto(canonPhrases, `${a.w} ${b.w} ${c.w}`);
      }
    }
    keyed.push({ toks, keys, content });
  }

  let contentWords = 0;
  canon.forEach((n) => {
    contentWords += n;
  });
  let repeatedPhrases = 0;
  if (canonPhrases) {
    canonPhrases.forEach((n) => {
      if (n >= 2) repeatedPhrases += 1;
    });
  } else {
    repeatedPhrases = phrases[2].ranked(2).length + phrases[3].ranked(2).length;
  }

  return {
    sentences: keyed,
    totalWords,
    uniqueWords: allWords.size,
    avgWordLength: letterTokens ? lettersTotal / letterTokens : 0,
    canon,
    canonSeq,
    contentWords,
    repeatedPhrases,
    words,
    phrases
  };
}

// --- Ranking ------------------------------------------------------------------------

interface PhraseCandidate {
  key: string;
  count: number;
  n: 2 | 3;
  rank: number;
}

/**
 * Suppress phrases that are mostly just part of a longer phrase, e.g. "learning model"
 * when "machine learning model" accounts for 80%+ of its uses.
 */
function withoutSubsumed<T extends { key: string; count: number; n: number }>(candidates: T[], trigrams: TermCounter): T[] {
  const containing = new Map<string, number>();
  trigrams.counts.forEach((count, key) => {
    if (count < 2) return;
    const parts = key.split(' ');
    for (const sub of [`${parts[0]} ${parts[1]}`, `${parts[1]} ${parts[2]}`]) {
      if ((containing.get(sub) || 0) < count) containing.set(sub, count);
    }
  });
  return candidates.filter((c) => c.n !== 2 || (containing.get(c.key) || 0) < 0.8 * c.count);
}

/** Phrase candidates of `minWords`–3 words, most frequent first (shorter phrases win ties). */
function rankedPhrases(c: TermCounts, minWords: number, minCount: number): PhraseCandidate[] {
  const candidates: PhraseCandidate[] = [];
  for (let n = minWords as 2 | 3; n <= 3; n++) {
    c.phrases[n].ranked(minCount).forEach(([key, count], rank) => candidates.push({ key, count, n, rank }));
  }
  return withoutSubsumed(candidates, c.phrases[3]).sort((x, y) => y.count - x.count || x.n - y.n || x.rank - y.rank);
}

export interface RankedTerms {
  keywords: Term[];
  phrases: Term[];
  related: Term[];
}

export function rankTerms(c: TermCounts, options: Options): RankedTerms {
  const { maxKeywords, minPhraseWords } = options;
  const toTerm = (key: string, freq: number, counter: TermCounter, withMetrics: boolean): Term => {
    const forms = counter.forms(key);
    const word = forms[0];
    const intentInfo = classifySearchIntent(word);
    const term: Term = { word, key, freq, intent: null };
    if (intentInfo.signals.length) {
      term.intent = intentInfo.intent;
      term.intentSignals = intentInfo.signals;
    }
    if (forms.length > 1) term.forms = forms;
    if (withMetrics) {
      term.density = (freq / c.totalWords) * 100;
      const idf = idfOf(word);
      term.tfidf = idf === null ? null : (freq / c.totalWords) * idf;
    }
    return term;
  };

  // Primary terms: single words, or phrases when a minimum phrase length is set
  const keywords = minPhraseWords <= 1
    ? c.words.ranked().slice(0, maxKeywords).map(([key, n]) => toTerm(key, n, c.words, true))
    : rankedPhrases(c, minPhraseWords, 1).slice(0, maxKeywords).map((m) => toTerm(m.key, m.count, c.phrases[m.n], true));

  // Key phrases: repeated multi-word phrases only
  const phrases = rankedPhrases(c, Math.max(2, minPhraseWords), 2)
    .slice(0, Math.floor(maxKeywords / 2))
    .map((m) => toTerm(m.key, m.count, c.phrases[m.n], true));

  const related = relatedTerms(c, keywords).map((r) => {
    const term = toTerm(r.key, r.near, c.words.count(r.key) ? c.words : r.forms, false);
    term.lift = Math.round(r.lift * 10) / 10;
    term.total = r.total;
    return term;
  });

  return { keywords, phrases, related };
}

/**
 * Content words found near the top keywords (within LATENT_WINDOW content words,
 * same sentence) more often than chance, ranked by log-likelihood rather than raw count.
 */
function relatedTerms(c: TermCounts, keywords: Term[]) {
  const seeds = new Set<string>();
  for (const t of keywords.slice(0, 15)) {
    const wordParts = t.word.split(' ');
    t.key.split(' ').forEach((k, i) => {
      if (!STOP_WORDS.has(wordParts[i])) seeds.add(k);
    });
  }
  const near = new Map<string, number>();
  const totals = new Map<string, number>();
  const forms = new TermCounter();
  let positions = 0;
  let windowPositions = 0;
  for (const s of c.sentences) {
    const idx = s.content;
    const inWindow = new Uint8Array(idx.length);
    for (let i = 0; i < idx.length; i++) {
      if (!seeds.has(s.keys[idx[i]] as string)) continue;
      const hi = Math.min(idx.length - 1, i + LATENT_WINDOW);
      for (let j = Math.max(0, i - LATENT_WINDOW); j <= hi; j++) inWindow[j] = 1;
    }
    for (let j = 0; j < idx.length; j++) {
      const key = s.keys[idx[j]] as string;
      if (seeds.has(key)) continue;
      positions += 1;
      countInto(totals, key);
      if (inWindow[j]) {
        windowPositions += 1;
        countInto(near, key);
        forms.add(key, s.toks[idx[j]].w);
      }
    }
  }
  const scored: { key: string; near: number; total: number; g2: number; lift: number; forms: TermCounter }[] = [];
  if (windowPositions > 0 && windowPositions < positions) {
    near.forEach((a, key) => {
      if (a < 2) return;
      const f = totals.get(key) as number;
      const expected = (windowPositions * f) / positions;
      if (a <= expected) return;
      const g2 = logLikelihood(a, windowPositions - a, f - a, positions - windowPositions - (f - a));
      scored.push({ key, near: a, total: f, g2, lift: a / expected, forms });
    });
  }
  return scored.sort((x, y) => y.g2 - x.g2 || y.near - x.near).slice(0, 20);
}

// --- Occurrences --------------------------------------------------------------------

/**
 * Finder for occurrences of term keys (one to three words) in keyed sentences.
 * Returns, for one sentence, [key, token index] for every occurrence.
 */
export function termFinder(termKeys: Iterable<string>): (keys: readonly (string | null)[]) => [string, number][] {
  const wanted = new Set<string>();
  const lengths = new Set<number>();
  const phraseStarts = new Set<string>();
  for (const key of termKeys) {
    wanted.add(key);
    const parts = key.split(' ');
    lengths.add(parts.length);
    if (parts.length > 1) phraseStarts.add(parts[0]);
  }
  return (keys) => {
    const out: [string, number][] = [];
    for (const n of lengths) {
      for (let i = 0; i + n <= keys.length; i++) {
        let key = keys[i];
        if (key === null) continue;
        if (n > 1) {
          if (!phraseStarts.has(key) || keys[i + 1] === null || (n === 3 && keys[i + 2] === null)) continue;
          key = n === 2 ? `${key} ${keys[i + 1]}` : `${key} ${keys[i + 1]} ${keys[i + 2]}`;
        }
        if (wanted.has(key)) out.push([key, i]);
      }
    }
    return out;
  };
}

/** Where each listed term occurs across the text: binned counts, first use and decile coverage. */
export function attachSpread(lists: Term[][], sentences: readonly KeyedSentence[], totalWords: number): void {
  const acc = new Map<string, { bins: number[]; first: number; deciles: Set<number> }>();
  for (const list of lists) {
    for (const term of list) {
      if (!acc.has(term.key)) acc.set(term.key, { bins: new Array(SPREAD_BINS).fill(0), first: -1, deciles: new Set() });
    }
  }
  const find = termFinder(acc.keys());
  let pos = 0;
  for (const s of sentences) {
    for (const [key, i] of find(s.keys)) {
      const a = acc.get(key)!;
      const at = (pos + i) / totalWords;
      a.bins[Math.min(SPREAD_BINS - 1, Math.floor(at * SPREAD_BINS))] += 1;
      a.deciles.add(Math.min(9, Math.floor(at * 10)));
      if (a.first < 0) a.first = at;
    }
    pos += s.keys.length;
  }
  for (const list of lists) {
    for (const term of list) {
      const a = acc.get(term.key)!;
      term.spread = { bins: a.bins, first: Math.round(Math.max(0, a.first) * 100), coverage: a.deciles.size };
    }
  }
}
