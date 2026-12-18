import { describe, expect, it } from 'vitest';
import { louvain, termGraph, type PairCounts } from '../../src/core/graph';
import type { Edge } from '../../src/core';

const edge = (a: number, b: number, strength = 1): Edge => ({ a, b, shared: 2, strength });

/** Pair counts from [a, b, shared] triples. */
function pairs(sentences: number[], shared: [number, number, number][]): PairCounts {
  return { sentences, shared: new Map(shared.map(([a, b, n]) => [a * 1000 + b, n])) };
}

const word = (w: string) => ({ word: w });

/** Newman's modularity of a partition of a weighted graph. */
function modularity(edges: Edge[], c: number[]): number {
  const m = edges.reduce((s, e) => s + e.strength, 0);
  const degree = new Map<number, number>();
  for (const e of edges) {
    degree.set(e.a, (degree.get(e.a) || 0) + e.strength);
    degree.set(e.b, (degree.get(e.b) || 0) + e.strength);
  }
  const inside = new Map<number, number>();
  const total = new Map<number, number>();
  for (const e of edges) if (c[e.a] === c[e.b]) inside.set(c[e.a], (inside.get(c[e.a]) || 0) + e.strength);
  for (const [n, d] of degree) total.set(c[n], (total.get(c[n]) || 0) + d);
  let q = 0;
  for (const [comm, t] of total) q += (inside.get(comm) || 0) / m - (t / (2 * m)) ** 2;
  return q;
}

/** Zachary's karate club (1977), members numbered from 1. */
const KARATE: [number, number][] = [
  [1, 2], [1, 3], [1, 4], [1, 5], [1, 6], [1, 7], [1, 8], [1, 9], [1, 11], [1, 12], [1, 13], [1, 14], [1, 18], [1, 20], [1, 22], [1, 32],
  [2, 3], [2, 4], [2, 8], [2, 14], [2, 18], [2, 20], [2, 22], [2, 31], [3, 4], [3, 8], [3, 9], [3, 10], [3, 14], [3, 28], [3, 29], [3, 33],
  [4, 8], [4, 13], [4, 14], [5, 7], [5, 11], [6, 7], [6, 11], [6, 17], [7, 17], [9, 31], [9, 33], [9, 34], [10, 34], [14, 34], [15, 33],
  [15, 34], [16, 33], [16, 34], [19, 33], [19, 34], [20, 34], [21, 33], [21, 34], [23, 33], [23, 34], [24, 26], [24, 28], [24, 30], [24, 33],
  [24, 34], [25, 26], [25, 28], [25, 32], [26, 32], [27, 30], [27, 34], [28, 34], [29, 32], [29, 34], [30, 33], [30, 34], [31, 33], [31, 34],
  [32, 33], [32, 34], [33, 34],
];

describe('louvain', () => {
  it('separates two cliques joined by a weak link', () => {
    const edges = [edge(0, 1), edge(0, 2), edge(1, 2), edge(3, 4), edge(3, 5), edge(4, 5), edge(2, 3, 0.1)];
    const c = louvain(6, edges);
    expect(c[0]).toBe(c[1]);
    expect(c[1]).toBe(c[2]);
    expect(c[3]).toBe(c[4]);
    expect(c[4]).toBe(c[5]);
    expect(c[0]).not.toBe(c[3]);
  });

  it('finds the known communities of Zachary’s karate club', () => {
    const edges = KARATE.map(([a, b]) => edge(a - 1, b - 1));
    const c = louvain(34, edges);
    // The best partition known has modularity 0.4198; Louvain usually finds 0.4188
    expect(modularity(edges, c)).toBeGreaterThan(0.415);
    expect(new Set(c).size).toBeGreaterThanOrEqual(3);
    expect(new Set(c).size).toBeLessThanOrEqual(5);
    // The instructor (1) and the administrator (34) end up in different groups
    expect(c[0]).not.toBe(c[33]);
  });

  it('is deterministic and leaves unlinked nodes alone', () => {
    const edges = [edge(0, 1), edge(1, 2, 0.5), edge(3, 4)];
    const first = louvain(6, edges);
    expect(louvain(6, edges)).toEqual(first);
    expect(first.filter((c) => c === first[5])).toHaveLength(1);
  });

  it('handles a graph without links', () => {
    expect(louvain(3, [])).toEqual([0, 1, 2]);
  });
});

describe('termGraph', () => {
  it('weights links by association, so a term used everywhere is not the strongest link', () => {
    // "the" is in 40 sentences and shares 4 with "cat"; "cat" and "dog" share 3 of their 4
    const g = termGraph(['the', 'cat', 'dog'].map(word), pairs([40, 4, 4], [[0, 1, 4], [1, 2, 3], [0, 2, 3]]));
    expect(g.edges[0]).toEqual({ a: 1, b: 2, shared: 3, strength: 0.75 });
    expect(g.edges.find((e) => e.a === 0 && e.b === 1)?.strength).toBe(0.316);
  });

  it('needs two shared sentences when enough pairs have them', () => {
    const g = termGraph(['a', 'b', 'c', 'd'].map(word), pairs([5, 5, 5, 5], [[0, 1, 3], [0, 2, 2], [1, 2, 2], [2, 3, 2], [0, 3, 1]]));
    expect(g.edges.some((e) => e.shared === 1)).toBe(false);
  });

  it('accepts single shared sentences when few pairs share more', () => {
    const g = termGraph(['a', 'b', 'c', 'd'].map(word), pairs([2, 2, 2, 2], [[0, 1, 2], [2, 3, 1]]));
    expect(g.edges.map((e) => [e.a, e.b])).toEqual([[0, 1], [2, 3]]);
  });

  it('keeps each term’s strongest links', () => {
    // Term 0 links to everything; the others link only to it
    const shared: [number, number, number][] = [1, 2, 3, 4, 5, 6].map((b) => [0, b, 2 + b]);
    const g = termGraph(['hub', 'a', 'b', 'c', 'd', 'e', 'f'].map(word), pairs([30, 10, 10, 10, 10, 10, 10], shared));
    // Every spoke is some term's strongest link, so all survive
    expect(g.edges).toHaveLength(6);
  });

  it('drops weak links that no term needs', () => {
    // A 5-clique: each term keeps its 3 strongest; the weakest pair is no one's top three
    const shared: [number, number, number][] = [];
    for (let a = 0; a < 5; a++) for (let b = a + 1; b < 5; b++) shared.push([a, b, a === 3 && b === 4 ? 2 : 6 + a + b]);
    const g = termGraph(['a', 'b', 'c', 'd', 'e'].map(word), pairs([20, 20, 20, 20, 20], shared));
    expect(g.edges.some((e) => e.a === 3 && e.b === 4)).toBe(false);
  });

  it('names topics after their leading terms without repeating them', () => {
    const words = ['search engine', 'search engine optimization', 'google search', 'web pages', 'cats', 'dogs'];
    const g = termGraph(words.map(word), pairs([9, 6, 5, 4, 3, 3], [[0, 1, 5], [0, 2, 4], [1, 2, 3], [0, 3, 3], [2, 3, 2], [4, 5, 3]]));
    // "search engine optimization" repeats the first term; a third term would make the name too long
    expect(g.topics.map((t) => t.name)).toEqual(['search engine · google search', 'cats · dogs']);
    expect(g.clusters).toEqual([0, 0, 0, 0, 1, 1]);
    expect(g.topics[0].members[0]).toBe(0);
  });

  it('leaves terms with no links out of every topic', () => {
    const g = termGraph(['a', 'b', 'c'].map(word), pairs([3, 3, 3], [[0, 1, 2]]));
    expect(g.nodes).toBe(3);
    expect(g.clusters).toEqual([0, 0, -1]);
    expect(g.topics).toHaveLength(1);
  });
});
