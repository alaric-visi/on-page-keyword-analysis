/**
 * Force layout: links pull associated terms together (stronger links pull closer), terms repel
 * each other, nodes don't overlap, and each topic is drawn towards its own area.
 * d3-force starts from fixed positions and a seeded random source, so the layout is repeatable.
 */
import { forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY, type Simulation } from 'd3-force';
import type { GLink, GNode, Scene } from './model';

/** Ticks run at once when motion is reduced, instead of animating. */
export const STATIC_TICKS = 300;

export function createLayout(scene: Scene): Simulation<GNode, GLink> {
  const anchorOf = (n: GNode) => scene.topics[n.topic]?.anchor ?? { x: 0, y: 0 };
  const degree = (n: GNode) => Math.max(1, n.links.length);
  return forceSimulation<GNode, GLink>(scene.nodes)
    .force(
      'link',
      forceLink<GNode, GLink>(scene.links)
        .distance((l) => l.source.r + l.target.r + 26 + (1 - l.strength) * 70)
        .strength((l) => (0.25 + 0.75 * l.strength) / Math.min(degree(l.source), degree(l.target)))
    )
    .force('charge', forceManyBody<GNode>().strength((n) => -90 - n.r * 5).distanceMax(420))
    .force('collide', forceCollide<GNode>((n) => n.r + 7).strength(0.9))
    .force('x', forceX<GNode>((n) => anchorOf(n).x).strength((n) => (n.topic >= 0 ? 0.09 : 0.025)))
    .force('y', forceY<GNode>((n) => anchorOf(n).y).strength((n) => (n.topic >= 0 ? 0.09 : 0.025)))
    .stop();
}
