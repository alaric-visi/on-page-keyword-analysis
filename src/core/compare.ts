/** Competitor comparison: topic gaps, strengths, entity gaps and each page's distinctive terms. */
import { concordance } from './concordance';
import { isGenericWord } from './frequency';
import { sentencesOf } from './sentences';
import { stem } from './text/porter2';
import type { AnalysedPage, ComparedPage, Comparison, EntityGap, Gap, Results, Source } from './types';
import { countInto } from './util';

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
    if (!surfaces.has(key)) surfaces.set(key, new Map());
    countInto(surfaces.get(key)!, surface);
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
    entities: (r.entities || []).length,
    distinctive
  };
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
  const profiles = [mine].concat(theirs);

  // Display form of a key: its most common surface form across all pages
  const allSurfaces = new Map<string, Map<string, number>>();
  for (const p of profiles) {
    p.surfaces.forEach((m, key) => {
      if (!allSurfaces.has(key)) allSurfaces.set(key, new Map());
      const all = allSurfaces.get(key)!;
      m.forEach((count, surface) => all.set(surface, (all.get(surface) || 0) + count));
    });
  }
  const displayOf = (key: string) => Array.from(allSurfaces.get(key)!.entries()).sort((a, b) => b[1] - a[1])[0][0];
  /** Uses per 1,000 words. */
  const rate = (p: Profile, key: string) => ((p.counts.get(key) || 0) / p.total) * 1000;

  // Gaps
  const candidates = new Set<string>();
  theirs.forEach((p) => p.counts.forEach((count, key) => count >= 2 && candidates.add(key)));
  const gaps: Gap[] = [];
  candidates.forEach((key) => {
    const using: number[] = [];
    theirs.forEach((p, i) => {
      if ((p.counts.get(key) || 0) >= 2) using.push(i);
    });
    if (using.length < need) return;
    const term = displayOf(key);
    if (isGenericWord(term)) return;
    const theirRate = median(using.map((i) => rate(theirs[i], key)));
    const yours = mine.counts.get(key) || 0;
    const yourRate = rate(mine, key);
    const status = !yours ? 'missing' : yourRate < theirRate / 3 ? 'underused' : null;
    if (!status) return;
    gaps.push({ term, key, competitors: using, theirRate: Math.round(theirRate * 10) / 10, yours, yourRate: Math.round(yourRate * 10) / 10, status });
  });
  gaps.sort((a, b) => b.competitors.length - a.competitors.length || b.theirRate - a.theirRate || a.term.localeCompare(b.term));
  // Words that are just parts of names (e.g. "salomon", "mont-blanc") belong in the entity gaps instead
  const nameWords = new Set<string>();
  competitors.forEach((c) => (c.results.entities || []).forEach((e) => e.word.toLowerCase().split(/\s+/).forEach((w) => nameWords.add(w))));
  const topGaps = foldWords(gaps, (g) => g.key, (g) => g.competitors.join(','))
    .filter((g) => !g.term.split(' ').every((w) => nameWords.has(w)))
    .slice(0, MAX_GAPS);

  // Strengths: topics you cover that no competitor mentions at all
  const strengths: Comparison['strengths'] = [];
  mine.counts.forEach((count, key) => {
    if (count < 3 || theirs.some((p) => p.counts.has(key))) return;
    const term = displayOf(key);
    if (!isGenericWord(term)) strengths.push({ term, key, yours: count });
  });
  strengths.sort((a, b) => b.yours - a.yours || a.term.localeCompare(b.term));

  // Distinctive terms per page: TF-IDF across this set of pages
  const df = new Map<string, number>();
  profiles.forEach((p) => p.counts.forEach((_, key) => countInto(df, key)));
  const distinctive = profiles.map((p) => {
    const scored: [string, number][] = [];
    p.counts.forEach((count, key) => {
      const d = df.get(key)!;
      if (count < 2 || d === profiles.length) return;
      const term = displayOf(key);
      if (isGenericWord(term)) return;
      scored.push([term, (count / p.total) * Math.log(profiles.length / d)]);
    });
    return foldWords(scored.sort((a, b) => b[1] - a[1]).slice(0, 12), (x) => x[0]).slice(0, DISTINCTIVE_TERMS).map(([term]) => term);
  });

  // Entity gaps
  const mainEntities = new Set((main.results.entities || []).map((e) => e.key));
  const entityUse = new Map<string, EntityGap>();
  competitors.forEach((c, i) => {
    for (const e of c.results.entities || []) {
      if (!entityUse.has(e.key)) entityUse.set(e.key, { name: e.word, type: e.type, competitors: [], mentions: 0 });
      const u = entityUse.get(e.key)!;
      u.competitors.push(i);
      u.mentions += e.freq;
    }
  });
  const entityGaps: EntityGap[] = [];
  entityUse.forEach((u, key) => {
    if (u.competitors.length < need || mainEntities.has(key)) return;
    if (concordance(main.source, u.name, { limit: 1 }).total) return; // mentioned, just not detected as a name
    entityGaps.push(u);
  });
  entityGaps.sort((a, b) => b.competitors.length - a.competitors.length || b.mentions - a.mentions);

  return {
    competitorCount: n,
    need,
    pages: [summary(main.results, 'Your page', distinctive[0])]
      .concat(competitors.map((c, i) => summary(c.results, c.label || `Competitor ${i + 1}`, distinctive[i + 1]))),
    gaps: topGaps,
    strengths: foldWords(strengths, (x) => x.term).slice(0, MAX_STRENGTHS),
    entityGaps: entityGaps.slice(0, MAX_ENTITY_GAPS)
  };
}
