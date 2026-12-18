/**
 * Term graphs: which of the top terms are used in the same sentences, how strongly they're
 * associated, and the topics they form.
 *
 * Links are weighted by association rather than raw co-occurrence, so a term used everywhere
 * doesn't link to everything: strength = shared sentences / √(sentences A × sentences B)
 * (the cosine, or Ochiai, coefficient). Topics come from Louvain modularity clustering over
 * those strengths, run in a fixed order so the same text always gives the same topics.
 */
import { termFinder, type KeyedSentence } from './terms';
import type { Edge, Term, TermGraph, Topic } from './types';
import { countInto } from './util';

/** Terms shown in a graph: the default, and the range the option allows. */
export const GRAPH_NODES = { default: 30, min: 10, max: 60 } as const;

/** Pair codes a * PAIR + b for node indexes a < b (PAIR must exceed GRAPH_NODES.max). */
const PAIR = 1000;
/** Pairs need this many shared sentences to be linked, when any pair has that many. */
const MIN_SHARED = 2;
/** Each term keeps links to this many of its strongest associates (more if they keep it). */
const LINKS_PER_TERM = 3;
/** Louvain resolution: above 1 favours more, smaller topics. */
const RESOLUTION = 1;
/** Topic names stop at two terms past this length. */
const MAX_NAME_LENGTH = 36;

/** How often the graphed terms share sentences. */
export interface PairCounts {
  /** Sentences each graphed term appears in. */
  sentences: number[];
  /** Pair code → sentences shared by the pair. */
  shared: Map<number, number>;
}

function countPairs(counts: Map<number, number>, nodes: Iterable<number>): void {
  const ids = Array.from(nodes).sort((a, b) => a - b);
  for (let a = 0; a < ids.length; a++) {
    for (let b = a + 1; b < ids.length; b++) countInto(counts, ids[a] * PAIR + ids[b]);
  }
}

/** Sentence co-occurrence between the first `limit` terms of each list. */
export function termPairs(lists: Term[][], sentences: readonly KeyedSentence[], limit: number): PairCounts[] {
  const lookup = new Map<string, [list: number, node: number][]>();
  lists.forEach((list, li) => {
    list.slice(0, limit).forEach((term, ni) => {
      if (!lookup.has(term.key)) lookup.set(term.key, []);
      lookup.get(term.key)!.push([li, ni]);
    });
  });
  const find = termFinder(lookup.keys());
  const out: PairCounts[] = lists.map((list) => ({ sentences: new Array(Math.min(limit, list.length)).fill(0), shared: new Map() }));
  for (const s of sentences) {
    const present = lists.map(() => new Set<number>());
    for (const [key] of find(s.keys)) {
      for (const [li, ni] of lookup.get(key)!) present[li].add(ni);
    }
    present.forEach((set, li) => {
      for (const ni of set) out[li].sentences[ni] += 1;
      if (set.size >= 2) countPairs(out[li].shared, set);
    });
  }
  return out;
}

/** Entities mentioned in the same sentences. */
export function entityPairs(entities: { sentences: number[] }[], limit: number): PairCounts {
  const sets = entities.slice(0, limit).map((e) => new Set(e.sentences));
  const shared = new Map<number, number>();
  for (let a = 0; a < sets.length; a++) {
    for (let b = a + 1; b < sets.length; b++) {
      let n = 0;
      for (const si of sets[b]) if (sets[a].has(si)) n += 1;
      if (n) shared.set(a * PAIR + b, n);
    }
  }
  return { sentences: sets.map((s) => s.size), shared };
}

/**
 * Every pair sharing enough sentences, strongest first. Pairs sharing a single sentence count
 * only when too few share more, as in phrase lists, where few phrases meet twice.
 */
function associations({ sentences, shared }: PairCounts): Edge[] {
  let repeated = 0;
  for (const n of shared.values()) if (n >= MIN_SHARED) repeated += 1;
  const minShared = repeated >= sentences.length ? MIN_SHARED : 1;
  const edges: Edge[] = [];
  for (const [code, n] of shared) {
    if (n < minShared) continue;
    const a = Math.floor(code / PAIR);
    const b = code % PAIR;
    const strength = Math.round((n / Math.sqrt(sentences[a] * sentences[b])) * 1000) / 1000;
    edges.push({ a, b, shared: n, strength });
  }
  return edges.sort((x, y) => y.strength - x.strength || y.shared - x.shared || x.a - y.a || x.b - y.b);
}

/** The links drawn: each term's strongest few, so the graph stays readable. */
function strongestLinks(edges: readonly Edge[], size: number): Edge[] {
  const kept = new Array<number>(size).fill(0);
  const keep = new Set<Edge>();
  // Edges arrive strongest first, so each term's first links are its strongest
  for (const e of edges) {
    if (kept[e.a] < LINKS_PER_TERM || kept[e.b] < LINKS_PER_TERM) {
      keep.add(e);
      kept[e.a] += 1;
      kept[e.b] += 1;
    }
  }
  return edges.filter((e) => keep.has(e));
}

/**
 * Louvain modularity clustering: move each node to the neighbouring community that most
 * improves modularity, merge communities into nodes, and repeat until nothing moves.
 * Nodes are visited in index order and ties go to the lower community, so it's deterministic.
 * Returns a community id per node.
 */
export function louvain(size: number, edges: readonly Edge[], resolution = RESOLUTION): number[] {
  let membership = Array.from({ length: size }, (_, i) => i);
  // The current level's graph: neighbour weights, and weight inside each node
  let adj: Map<number, number>[] = Array.from({ length: size }, () => new Map());
  let inner: number[] = new Array(size).fill(0);
  for (const { a, b, strength: w } of edges) {
    adj[a].set(b, (adj[a].get(b) || 0) + w);
    adj[b].set(a, (adj[b].get(a) || 0) + w);
  }
  const total = edges.reduce((sum, e) => sum + e.strength, 0) * 2;
  if (!total) return membership;

  for (let level = 0; level < 20; level++) {
    const n = adj.length;
    const degree = adj.map((m, i) => 2 * inner[i] + Array.from(m.values()).reduce((s, w) => s + w, 0));
    const community = Array.from({ length: n }, (_, i) => i);
    const tot = degree.slice();
    let movedAtAll = false;
    for (let pass = 0; pass < 50; pass++) {
      let moved = false;
      for (let i = 0; i < n; i++) {
        const own = community[i];
        tot[own] -= degree[i];
        const links = new Map<number, number>();
        for (const [j, w] of adj[i]) links.set(community[j], (links.get(community[j]) || 0) + w);
        const gain = (c: number) => (links.get(c) || 0) - (resolution * tot[c] * degree[i]) / total;
        let best = own;
        let bestGain = gain(own);
        for (const c of [...links.keys()].sort((x, y) => x - y)) {
          const g = gain(c);
          if (g > bestGain + 1e-12) {
            best = c;
            bestGain = g;
          }
        }
        tot[best] += degree[i];
        if (best !== own) {
          community[i] = best;
          moved = true;
          movedAtAll = true;
        }
      }
      if (!moved) break;
    }
    if (!movedAtAll) break;

    // Merge each community into one node, numbered in order of first appearance
    const renumber = new Map<number, number>();
    for (const c of community) if (!renumber.has(c)) renumber.set(c, renumber.size);
    const next: Map<number, number>[] = Array.from({ length: renumber.size }, () => new Map());
    const nextInner: number[] = new Array(renumber.size).fill(0);
    for (let i = 0; i < n; i++) {
      const ci = renumber.get(community[i])!;
      nextInner[ci] += inner[i];
      for (const [j, w] of adj[i]) {
        const cj = renumber.get(community[j])!;
        if (ci === cj) nextInner[ci] += w / 2; // each internal link is seen from both ends
        else next[ci].set(cj, (next[ci].get(cj) || 0) + w);
      }
    }
    membership = membership.map((m) => renumber.get(community[m])!);
    adj = next;
    inner = nextInner;
  }
  return membership;
}

/** Whether one term's words appear, in order, within the other's. */
const overlaps = (x: string, y: string) => ` ${x} `.includes(` ${y} `) || ` ${y} `.includes(` ${x} `);

/** A topic's name: its leading terms, leaving out any that repeat a term already in the name. */
function topicName(words: readonly string[], ranked: number[]): string {
  const chosen: string[] = [];
  for (const i of ranked) {
    if (chosen.some((w) => overlaps(w, words[i]))) continue;
    if (chosen.length === 2 && (ranked.length <= 3 || [...chosen, words[i]].join(' · ').length > MAX_NAME_LENGTH)) break;
    chosen.push(words[i]);
    if (chosen.length === 3) break;
  }
  return chosen.join(' · ');
}

/**
 * Topics of two or more linked terms, largest first. Members are ranked by how central they
 * are to the topic (the strength of their links inside it) weighted by how widely they're used.
 */
function topics(words: readonly string[], sentences: readonly number[], edges: readonly Edge[], membership: number[]): { clusters: number[]; topics: Topic[] } {
  const centrality = new Array<number>(words.length).fill(0);
  for (const e of edges) {
    if (membership[e.a] !== membership[e.b]) continue;
    centrality[e.a] += e.strength;
    centrality[e.b] += e.strength;
  }
  const weight = centrality.map((c, i) => c * Math.sqrt(sentences[i]));
  const groups = new Map<number, number[]>();
  membership.forEach((c, i) => {
    if (!groups.has(c)) groups.set(c, []);
    groups.get(c)!.push(i);
  });
  const ordered = Array.from(groups.values())
    .filter((m) => m.length > 1)
    .sort((x, y) => y.length - x.length || x[0] - y[0]);
  const clusters = new Array<number>(words.length).fill(-1);
  const out = ordered.map((members, ci) => {
    for (const i of members) clusters[i] = ci;
    const ranked = members.slice().sort((x, y) => weight[y] - weight[x] || x - y);
    return { name: topicName(words, ranked), members: ranked };
  });
  return { clusters, topics: out };
}

/** The graph of the first terms of a list, from their sentence co-occurrence. */
export function termGraph(terms: readonly Pick<Term, 'word'>[], pairs: PairCounts): TermGraph {
  const size = pairs.sentences.length;
  const words = terms.slice(0, size).map((t) => t.word);
  const all = associations(pairs);
  const { clusters, topics: named } = topics(words, pairs.sentences, all, louvain(size, all));
  return { nodes: size, edges: strongestLinks(all, size), clusters, topics: named };
}
