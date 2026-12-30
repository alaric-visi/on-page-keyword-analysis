import { describe, expect, it } from 'vitest';
import { zoomIdentity } from 'd3-zoom';
import type { Term, TermGraph } from '../../src/core';
import { bestMatch, matchingNodes, neighbourIn } from '../../src/ui/graph/find';
import { createLayout, STATIC_TICKS } from '../../src/ui/graph/layout';
import { buildScene } from '../../src/ui/graph/model';
import { emphasis, nodeAt, type ViewState } from '../../src/ui/graph/renderer';

const term = (word: string, freq: number): Term => ({ word, key: word, freq, intent: null });

const terms = [term('cache', 40), term('server', 20), term('response', 10), term('http', 30), term('header', 12), term('alone', 5)];

/** Two topics of three and two terms, and one term on its own. */
const graph: TermGraph = {
  nodes: 6,
  edges: [
    { a: 0, b: 1, shared: 5, strength: 0.6 },
    { a: 0, b: 2, shared: 3, strength: 0.4 },
    { a: 1, b: 2, shared: 2, strength: 0.3 },
    { a: 3, b: 4, shared: 4, strength: 0.7 },
    { a: 2, b: 3, shared: 2, strength: 0.1 }
  ],
  clusters: [0, 0, 0, 1, 1, -1],
  topics: [
    { name: 'cache · server', members: [0, 1, 2] },
    { name: 'http · header', members: [3, 4] }
  ]
};

const measure = (w: string) => w.length * 7;

function view(overrides: Partial<ViewState> = {}): ViewState {
  return { transform: zoomIdentity, width: 800, height: 500, dpr: 1, hover: null, selected: null, focus: null, keyboard: false, isolated: null, matches: null, minStrength: 0, labels: true, ...overrides };
}

describe('buildScene', () => {
  const scene = buildScene(terms, graph, measure, null);

  it('links nodes both ways, strongest first, and marks links inside a topic', () => {
    expect(scene.links).toHaveLength(5);
    expect(scene.nodes[0].links.map((l) => l.strength)).toEqual([0.6, 0.4]);
    expect(scene.links.find((l) => l.source.word === 'response' && l.target.word === 'http')?.inner).toBe(false);
    expect(scene.links.find((l) => l.source.word === 'cache' && l.target.word === 'server')?.inner).toBe(true);
  });

  it('sizes nodes by the square root of their counts', () => {
    const [cache, server] = scene.nodes;
    expect(cache.r).toBeGreaterThan(server.r);
    expect(scene.nodes.every((n) => n.r >= 5 && n.r <= 20)).toBe(true);
  });

  it('groups topic members and keeps loose terms apart', () => {
    expect(scene.topics.map((t) => t.members.map((n) => n.word))).toEqual([['cache', 'server', 'response'], ['http', 'header']]);
    expect(scene.loose.map((n) => n.word)).toEqual(['alone']);
  });

  it('keeps the position and pin of terms already on screen', () => {
    scene.nodes[1].x = 123;
    scene.nodes[1].y = 45;
    scene.nodes[1].pinned = true;
    scene.nodes[1].fx = 123;
    scene.nodes[1].fy = 45;
    const next = buildScene(terms, graph, measure, scene);
    expect(next.nodes[1]).toMatchObject({ x: 123, y: 45, pinned: true, fx: 123, fy: 45 });
    expect(next.nodes[0].pinned).toBe(false);
  });

  it('only shows as many terms as the graph has', () => {
    expect(buildScene(terms, { ...graph, nodes: 3, edges: graph.edges.slice(0, 3), clusters: [0, 0, 0], topics: [graph.topics[0]] }, measure, null).nodes).toHaveLength(3);
  });
});

describe('layout', () => {
  it('settles each topic into its own area of a wide frame', () => {
    const scene = buildScene(terms, graph, measure, null, 1.6);
    createLayout(scene).tick(STATIC_TICKS);
    const centre = (t: number) => scene.topics[t].members.reduce((s, n) => s + n.x, 0) / scene.topics[t].members.length;
    // The first topic starts on the left, the second on the right
    expect(centre(0)).toBeLessThan(centre(1));
    // Nodes don't overlap
    for (const a of scene.nodes) for (const b of scene.nodes) if (a !== b) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(a.r + b.r - 1);
  });

  it('is repeatable', () => {
    const run = () => {
      const s = buildScene(terms, graph, measure, null);
      createLayout(s).tick(STATIC_TICKS);
      return s.nodes.map((n) => [Math.round(n.x), Math.round(n.y)]);
    };
    expect(run()).toEqual(run());
  });
});

describe('emphasis', () => {
  const scene = buildScene(terms, graph, measure, null);
  const [, server, response, , header, alone] = scene.nodes;
  const bright = (v: ViewState) => scene.nodes.filter((n) => emphasis(scene, v).get(n) === 1).map((n) => n.word);

  it('shows everything by default', () => {
    expect(bright(view())).toHaveLength(6);
  });

  it('highlights the neighbourhood of the term under the pointer', () => {
    expect(bright(view({ hover: response }))).toEqual(['cache', 'server', 'response', 'http']);
  });

  it('ignores weaker links hidden by the strength filter', () => {
    expect(bright(view({ hover: response, minStrength: 0.35 }))).toEqual(['cache', 'response']);
  });

  it('highlights the keyboard-focused term only while the graph has keyboard focus', () => {
    expect(bright(view({ focus: header }))).toHaveLength(6);
    expect(bright(view({ focus: header, keyboard: true }))).toEqual(['http', 'header']);
  });

  it('keeps an isolated topic in front, whatever is highlighted', () => {
    expect(bright(view({ isolated: 1 }))).toEqual(['http', 'header']);
    expect(bright(view({ isolated: 1, hover: response }))).toEqual(['http']);
  });

  it('dims terms that don’t match the search', () => {
    expect(bright(view({ matches: new Set([server, alone]) }))).toEqual(['server', 'alone']);
  });
});

describe('nodeAt', () => {
  const scene = buildScene(terms, graph, measure, null);
  const [cache] = scene.nodes;

  it('finds the node under a point, with a generous target for small ones', () => {
    expect(nodeAt(scene, cache.x, cache.y, 1)).toBe(cache);
    expect(nodeAt(scene, cache.x + cache.r + 1, cache.y, 1)).toBe(cache);
    expect(nodeAt(scene, 10_000, 10_000, 1)).toBeNull();
  });
});

describe('finding terms', () => {
  const { nodes } = buildScene(terms, graph, (w) => w.length * 7, null);
  const node = (word: string) => nodes.find((n) => n.word === word)!;

  it('matches part of a word, ignoring case and surrounding spaces', () => {
    expect([...matchingNodes(nodes, ' HE ')!].map((n) => n.word)).toEqual(['cache', 'header']);
    expect(matchingNodes(nodes, '  ')).toBeNull();
  });

  it('prefers a whole word, then a prefix, then a part', () => {
    expect(bestMatch(nodes, 'http')?.word).toBe('http');
    expect(bestMatch(nodes, 'he')?.word).toBe('header');
    expect(bestMatch(nodes, 'spon')?.word).toBe('response');
    expect(bestMatch(nodes, 'zzz')).toBeNull();
    expect(bestMatch(nodes, '')).toBeNull();
  });

  it('moves to the nearest term in each direction', () => {
    const at = (word: string, x: number, y: number) => ({ ...node(word), x, y });
    const [mid, right, far, down, left, up] = [at('cache', 0, 0), at('server', 50, 5), at('response', 200, 0), at('http', 0, 60), at('header', -40, 0), at('alone', 5, -30)];
    const all = [mid, right, far, down, left, up];
    expect(neighbourIn(all, mid, 'ArrowRight', zoomIdentity)).toBe(right);
    expect(neighbourIn(all, mid, 'ArrowLeft', zoomIdentity)).toBe(left);
    expect(neighbourIn(all, mid, 'ArrowDown', zoomIdentity)).toBe(down);
    expect(neighbourIn(all, mid, 'ArrowUp', zoomIdentity)).toBe(up);
    expect(neighbourIn(all, far, 'ArrowRight', zoomIdentity)).toBeNull();
  });
});
