/** Finding a term in the graph: by typing part of it, or by moving from one to the next with the arrow keys. */
import type { ZoomTransform } from 'd3-zoom';
import type { GNode } from './model';

export type Direction = 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown';

const normalise = (query: string): string => query.trim().toLowerCase();

/** The terms containing the query, or null when it's empty. */
export function matchingNodes(nodes: readonly GNode[], query: string): Set<GNode> | null {
  const q = normalise(query);
  return q ? new Set(nodes.filter((n) => n.word.toLowerCase().includes(q))) : null;
}

/** The term that fits the query best: the same word, else one that starts with it, else one that contains it. */
export function bestMatch(nodes: readonly GNode[], query: string): GNode | null {
  const q = normalise(query);
  if (!q) return null;
  const find = (fits: (word: string) => boolean) => nodes.find((n) => fits(n.word.toLowerCase()));
  return find((w) => w === q) ?? find((w) => w.startsWith(q)) ?? find((w) => w.includes(q)) ?? null;
}

/** The nearest term in an arrow's direction, on screen. Terms off to the side count as further away. */
export function neighbourIn(nodes: readonly GNode[], from: GNode, dir: Direction, t: ZoomTransform): GNode | null {
  const horizontal = dir === 'ArrowLeft' || dir === 'ArrowRight';
  const sign = dir === 'ArrowRight' || dir === 'ArrowDown' ? 1 : -1;
  let best: GNode | null = null;
  let bestScore = Infinity;
  for (const n of nodes) {
    if (n === from) continue;
    const dx = t.applyX(n.x) - t.applyX(from.x);
    const dy = t.applyY(n.y) - t.applyY(from.y);
    const ahead = sign * (horizontal ? dx : dy);
    if (ahead <= 1) continue;
    const score = ahead + Math.abs(horizontal ? dy : dx) * 2;
    if (score < bestScore) {
      best = n;
      bestScore = score;
    }
  }
  return best;
}
