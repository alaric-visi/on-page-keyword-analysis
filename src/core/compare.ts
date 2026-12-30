/** Competitor comparison: topic gaps, strengths, entity gaps and each page's distinctive terms. */
import { concordance } from './concordance';
import { isGenericWord } from './frequency';
import { sentencesOf } from './sentences';
import { stem } from './text/porter2';
import type { AnalysedPage, ComparedPage, Comparison, EntityGap, Gap, Results, Source } from './types';
import { byCount, countInto, getOrAdd } from './util';

const MAX_GAPS = 25;
const MAX_STRENGTHS = 12;
const MAX_ENTITY_GAPS = 15;
const DISTINCTIVE_TERMS = 5;

interface Profile {
  /** Stemmed content words and two-word phrases → uses. */
  counts: Map<string, number>;
  /** Key → surface form → uses. */
  surfaces: Map<string, Map<string, number>>;
  total: number;
}

/** Stemmed content words (3+ letters) and two-word phrases for one source. */
function termProfile(source: Source): Profile {
  const counts = new Map<string, number>();
  const surfaces = new Map<string, Map<string, number>>();
  let total = 0;
  const add = (key: string, surface: string) => {
    countInto(counts, key);
    countInto(getOrAdd(surfaces, key, () => new Map()), surface);
  };
  for (const s of sentencesOf(source)) {
    const toks = s.toks;
    total += toks.length;
    for (let i = 0; i < toks.length; i++) {
      const t = toks[i];
      if (t.num || t.stop || t.len < 3) continue;
      add(stem(t.w), t.w);
      const n = toks[i + 1];
      if (n && !n.num && !n.stop && n.len >= 3) add(`${stem(t.w)} ${stem(n.w)}`, `${t.w} ${n.w}`);
    }
  }
  return { counts, surfaces, total: Math.max(1, total) };
}

function median(xs: number[]): number {
  const s = xs.slice().sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
}

/**
 * Drop single words already covered by a two-word item in the same group,
 * e.g. "compost" when "hot compost" is listed for the same competitors.
 */
function foldWords<T>(items: T[], textOf: (item: T) => string, groupOf: (item: T) => string = () => ''): T[] {
  const phraseWords = new Set<string>();
  for (const it of items) {
    const t = textOf(it);
    if (t.indexOf(' ') !== -1) t.split(' ').forEach((w) => phraseWords.add(`${w}|${groupOf(it)}`));
  }
  return items.filter((it) => textOf(it).indexOf(' ') !== -1 || !phraseWords.has(`${textOf(it)}|${groupOf(it)}`));
}

function summary(r: Results, label: string, distinctive: string[]): ComparedPage {
  return {
    label,
    url: r.url,
    title: r.title,
    words: r.stats.wordsProcessed,
    score: r.score.overall,
    readability: r.stats.readingScore,
    intent: r.pageIntent.intent,
    entities: r.entities.length,
    distinctive
  };
}

/** Uses per 1,000 words. */
const rate = (p: Profile, key: string): number => ((p.counts.get(key) || 0) / p.total) * 1000;

const round1 = (n: number): number => Math.round(n * 10) / 10;

/** The display form of each key: its most common surface form across all pages. */
function displayNames(profiles: readonly Profile[]): (key: string) => string {
  const all = new Map<string, Map<string, number>>();
  for (const p of profiles) {
    p.surfaces.forEach((forms, key) => {
      const merged = getOrAdd(all, key, () => new Map<string, number>());
      forms.forEach((count, surface) => countInto(merged, surface, count));
    });
  }
  return (key) => byCount(all.get(key)!)[0][0];
}

/** Topics at least `need` competitors use twice or more, which the main page lacks or uses far less. */
function findGaps(mine: Profile, theirs: readonly Profile[], need: number, displayOf: (key: string) => string): Gap[] {
  const usedBy = new Map<string, number[]>();
  theirs.forEach((p, i) => p.counts.forEach((count, key) => count >= 2 && getOrAdd(usedBy, key, () => []).push(i)));
  const gaps: Gap[] = [];
  usedBy.forEach((competitors, key) => {
    if (competitors.length < need) return;
    const term = displayOf(key);
    if (isGenericWord(term)) return;
    const theirRate = median(competitors.map((i) => rate(theirs[i], key)));
    const yours = mine.counts.get(key) || 0;
    const yourRate = rate(mine, key);
    if (yours && yourRate >= theirRate / 3) return;
    gaps.push({ term, key, competitors, theirRate: round1(theirRate), yours, yourRate: round1(yourRate), status: yours ? 'underused' : 'missing' });
  });
  return gaps.sort((a, b) => b.competitors.length - a.competitors.length || b.theirRate - a.theirRate || a.term.localeCompare(b.term));
}

/** Gaps without the words that are just parts of names (e.g. "salomon", "mont-blanc"): those belong in the entity gaps. */
function withoutNames(gaps: Gap[], competitors: readonly AnalysedPage[]): Gap[] {
  const nameWords = new Set(competitors.flatMap((c) => c.results.entities.flatMap((e) => e.word.toLowerCase().split(/\s+/))));
  return gaps.filter((g) => !g.term.split(' ').every((w) => nameWords.has(w)));
}

/** Topics the main page covers that no competitor mentions at all. */
function findStrengths(mine: Profile, theirs: readonly Profile[], displayOf: (key: string) => string): Comparison['strengths'] {
  const strengths: Comparison['strengths'] = [];
  mine.counts.forEach((count, key) => {
    if (count < 3 || theirs.some((p) => p.counts.has(key))) return;
    const term = displayOf(key);
    if (!isGenericWord(term)) strengths.push({ term, key, yours: count });
  });
  return strengths.sort((a, b) => b.yours - a.yours || a.term.localeCompare(b.term));
}

/** Each page's most distinctive terms: TF-IDF across this set of pages. */
function distinctiveTerms(profiles: readonly Profile[], displayOf: (key: string) => string): string[][] {
  const df = new Map<string, number>();
  profiles.forEach((p) => p.counts.forEach((_, key) => countInto(df, key)));
  return profiles.map((p) => {
    const scores = new Map<string, number>();
    p.counts.forEach((count, key) => {
      const d = df.get(key)!;
      if (count >= 2 && d < profiles.length) scores.set(key, (count / p.total) * Math.log(profiles.length / d));
    });
    const terms = byCount(scores).map(([key]) => displayOf(key)).filter((term) => !isGenericWord(term));
    return foldWords(terms.slice(0, 12), (term) => term).slice(0, DISTINCTIVE_TERMS);
  });
}

/** Names at least `need` competitors mention that the main page never does. */
function findEntityGaps(main: AnalysedPage, competitors: readonly AnalysedPage[], need: number): EntityGap[] {
  const mainEntities = new Set(main.results.entities.map((e) => e.key));
  const entityUse = new Map<string, EntityGap>();
  competitors.forEach((c, i) => {
    for (const e of c.results.entities) {
      const u = getOrAdd(entityUse, e.key, (): EntityGap => ({ name: e.word, type: e.type, competitors: [], mentions: 0 }));
      u.competitors.push(i);
      u.mentions += e.freq;
    }
  });
  return Array.from(entityUse)
    .filter(([key, u]) => u.competitors.length >= need && !mainEntities.has(key))
    .map(([, u]) => u)
    // Mentioned on the main page, just not detected as a name there
    .filter((u) => !concordance(main.source, u.name, { limit: 1 }).total)
    .sort((a, b) => b.competitors.length - a.competitors.length || b.mentions - a.mentions);
}

/**
 * Gaps: topics most competitors cover that the main page lacks or underuses.
 * Strengths: topics only the main page covers. Entity gaps: names most
 * competitors mention that the main page never does.
 */
export function compareSources(main: AnalysedPage, competitors: AnalysedPage[]): Comparison | null {
  const n = competitors.length;
  if (!n) return null;
  const need = n === 1 ? 1 : Math.max(2, Math.ceil(n / 2));
  const mine = termProfile(main.source);
  const theirs = competitors.map((c) => termProfile(c.source));
  const profiles = [mine, ...theirs];
  const displayOf = displayNames(profiles);
  const distinctive = distinctiveTerms(profiles, displayOf);
  const gaps = foldWords(findGaps(mine, theirs, need, displayOf), (g) => g.key, (g) => g.competitors.join(','));

  return {
    competitorCount: n,
    need,
    pages: [
      summary(main.results, 'Your page', distinctive[0]),
      ...competitors.map((c, i) => summary(c.results, c.label || `Competitor ${i + 1}`, distinctive[i + 1]))
    ],
    gaps: withoutNames(gaps, competitors).slice(0, MAX_GAPS),
    strengths: foldWords(findStrengths(mine, theirs, displayOf), (s) => s.term).slice(0, MAX_STRENGTHS),
    entityGaps: findEntityGaps(main, competitors, need).slice(0, MAX_ENTITY_GAPS)
  };
}
