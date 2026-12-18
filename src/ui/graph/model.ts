/** The graph's scene: nodes and links built from a term list and its graph data. */
import type { SimulationLinkDatum, SimulationNodeDatum } from 'd3-force';
import type { Intent, Term, TermGraph } from '../../core';

export interface GNode extends SimulationNodeDatum {
  /** Index in the term list (and the engine's graph data). */
  i: number;
  key: string;
  word: string;
  freq: number;
  density?: number;
  lift?: number;
  forms?: string[];
  intent: Intent | null;
  intentSignals?: string[];
  topic: number;
  /** Radius in layout units, from a square-root scale of uses. */
  r: number;
  labelWidth: number;
  pinned: boolean;
  /** Linked terms, strongest first. */
  links: GLink[];
  x: number;
  y: number;
}

export interface GLink extends SimulationLinkDatum<GNode> {
  source: GNode;
  target: GNode;
  strength: number;
  shared: number;
  /** Both ends in the same topic. */
  inner: boolean;
}

export interface GTopic {
  index: number;
  name: string;
  members: GNode[];
  /** Where its terms are drawn towards. */
  anchor: { x: number; y: number };
}

export interface Scene {
  nodes: GNode[];
  links: GLink[];
  topics: GTopic[];
  /** Terms not in any topic. */
  loose: GNode[];
}

const MIN_RADIUS = 5;
const MAX_RADIUS = 20;

export const otherEnd = (l: GLink, n: GNode): GNode => (l.source === n ? l.target : l.source);

/**
 * Topic anchors on an ellipse shaped like the frame, so topics settle into separate areas and
 * fill it. The largest topic starts on the left (top in a tall frame); a single one sits in the middle.
 */
function anchors(sizes: number[], aspect: number): { x: number; y: number }[] {
  if (sizes.length <= 1) return sizes.map(() => ({ x: 0, y: 0 }));
  const ring = 60 + 22 * sizes.length + 8 * Math.sqrt(sizes.reduce((s, n) => s + n, 0));
  // Wide frames spread topics across, tall ones down
  const wide = Math.min(2.2, Math.max(1, aspect));
  const tall = Math.min(2.2, Math.max(1, 1 / aspect));
  const start = aspect >= 1 ? Math.PI : -Math.PI / 2;
  return sizes.map((_, t) => {
    const angle = start + (t * 2 * Math.PI) / sizes.length;
    return { x: Math.cos(angle) * ring * wide, y: Math.sin(angle) * ring * tall };
  });
}

/**
 * Build the scene. Terms already on screen (same key) keep their position and pin, so
 * re-analysing with new options doesn't scramble the layout.
 */
export function buildScene(terms: Term[], graph: TermGraph, measure: (word: string) => number, previous: Scene | null, aspect = 1.6): Scene {
  const old = new Map((previous?.nodes ?? []).map((n) => [n.key, n]));
  const shown = terms.slice(0, graph.nodes);
  const maxFreq = Math.max(1, ...shown.map((t) => t.freq));
  const centres = anchors(graph.topics.map((t) => t.members.length), aspect);
  const seen = new Map<number, number>();

  const nodes: GNode[] = shown.map((t, i) => {
    const topic = graph.clusters[i] ?? -1;
    const prior = old.get(t.key);
    // Deterministic start: a small golden-angle spiral around the topic's anchor
    const k = seen.get(topic) ?? 0;
    seen.set(topic, k + 1);
    const centre = topic >= 0 ? centres[topic] : { x: 0, y: 0 };
    const spread = topic >= 0 ? 14 : 40;
    return {
      i,
      key: t.key,
      word: t.word,
      freq: t.freq,
      density: t.density,
      lift: t.lift,
      forms: t.forms,
      intent: t.intent,
      intentSignals: t.intentSignals,
      topic,
      r: MIN_RADIUS + (MAX_RADIUS - MIN_RADIUS) * Math.sqrt(t.freq / maxFreq),
      labelWidth: measure(t.word),
      pinned: prior?.pinned ?? false,
      links: [],
      x: prior?.x ?? centre.x + Math.cos(k * 2.39996) * spread * Math.sqrt(k + 1),
      y: prior?.y ?? centre.y + Math.sin(k * 2.39996) * spread * Math.sqrt(k + 1),
      fx: prior?.pinned ? prior.fx : undefined,
      fy: prior?.pinned ? prior.fy : undefined
    };
  });

  const links: GLink[] = graph.edges
    .filter((e) => e.a < nodes.length && e.b < nodes.length)
    .map((e) => ({ source: nodes[e.a], target: nodes[e.b], strength: e.strength, shared: e.shared, inner: nodes[e.a].topic >= 0 && nodes[e.a].topic === nodes[e.b].topic }));
  for (const l of links) {
    l.source.links.push(l);
    l.target.links.push(l);
  }
  for (const n of nodes) n.links.sort((x, y) => y.strength - x.strength);

  const topics = graph.topics.map((t, index) => ({ index, name: t.name, members: t.members.map((i) => nodes[i]).filter(Boolean), anchor: centres[index] }));
  return { nodes, links, topics, loose: nodes.filter((n) => n.topic < 0) };
}
