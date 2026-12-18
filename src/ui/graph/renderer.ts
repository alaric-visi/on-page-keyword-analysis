/**
 * Draws the graph on a canvas: topic outlines, links, nodes, then labels placed so they never
 * overlap. Layout coordinates go through the zoom transform; labels are drawn in screen space
 * so they stay the same size at every zoom.
 */
import { polygonHull } from 'd3-polygon';
import type { ZoomTransform } from 'd3-zoom';
import { otherEnd, type GLink, type GNode, type GTopic, type Scene } from './model';
import { topicColour, withAlpha, type Theme } from './palette';

export interface ViewState {
  transform: ZoomTransform;
  width: number;
  height: number;
  dpr: number;
  /** Node under the pointer. */
  hover: GNode | null;
  /** Node shown in the context panel. */
  selected: GNode | null;
  /** Node reached with the keyboard. */
  focus: GNode | null;
  /** Whether the canvas has keyboard focus: the focused node is only highlighted then. */
  keyboard: boolean;
  /** Topic shown on its own, from the legend. */
  isolated: number | null;
  /** Terms matching the search box. */
  matches: Set<GNode> | null;
  /** Links weaker than this are hidden. */
  minStrength: number;
  /** Label every term that fits, or only the ones in focus. */
  labels: boolean;
}

const LABEL_SIZE = 12;
const TOPIC_SIZE = 12;
const HULL_PAD = 16;
/** Pointer targets are at least this radius on screen, whatever the node's size. */
const HIT_RADIUS = 11;
/** Below this zoom, only the leading terms are labelled. */
const OVERVIEW_ZOOM = 0.55;
const OVERVIEW_LABELS = 8;
const DIM = 0.14;

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** The node whose neighbourhood is highlighted: the one pointed at, or reached with the keyboard. */
export const activeNode = (v: ViewState): GNode | null => v.hover ?? (v.keyboard ? v.focus : null);

/** How strongly to draw each node: dimmed when outside the isolated topic, search or highlighted neighbourhood. */
export function emphasis(scene: Scene, v: ViewState): Map<GNode, number> {
  const active = activeNode(v);
  const near = active ? new Set([active, ...active.links.filter((l) => l.strength >= v.minStrength).map((l) => otherEnd(l, active))]) : null;
  const out = new Map<GNode, number>();
  for (const n of scene.nodes) {
    // An isolated topic always wins; then the highlighted neighbourhood; then search matches
    const outside = v.isolated !== null && n.topic !== v.isolated;
    const unmatched = near ? !near.has(n) : !!v.matches && !v.matches.has(n);
    out.set(n, outside || unmatched ? DIM : 1);
  }
  return out;
}

/** The node at a layout point, if any; small nodes get a larger target. */
export function nodeAt(scene: Scene, x: number, y: number, k: number): GNode | null {
  let best: GNode | null = null;
  let bestDist = Infinity;
  for (const n of scene.nodes) {
    const d = Math.hypot(n.x - x, n.y - y);
    if (d <= Math.max(n.r + 2 / k, HIT_RADIUS / k) && d < bestDist) {
      best = n;
      bestDist = d;
    }
  }
  return best;
}

/** A padded outline around a topic's terms. */
function hullPoints(t: GTopic): [number, number][] | null {
  const pts: [number, number][] = [];
  for (const n of t.members) {
    const pad = n.r + HULL_PAD;
    for (let i = 0; i < 12; i++) pts.push([n.x + Math.cos((i * Math.PI) / 6) * pad, n.y + Math.sin((i * Math.PI) / 6) * pad]);
  }
  return polygonHull(pts);
}

/** A smooth closed curve through the midpoints of a convex outline. */
function tracePath(ctx: CanvasRenderingContext2D, hull: [number, number][]): void {
  const mid = (a: [number, number], b: [number, number]) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] as const;
  const n = hull.length;
  ctx.beginPath();
  const start = mid(hull[n - 1], hull[0]);
  ctx.moveTo(start[0], start[1]);
  for (let i = 0; i < n; i++) {
    const m = mid(hull[i], hull[(i + 1) % n]);
    ctx.quadraticCurveTo(hull[i][0], hull[i][1], m[0], m[1]);
  }
  ctx.closePath();
}

/** A gentle curve between two terms, always bending the same way so parallel links don't merge. */
function traceLink(ctx: CanvasRenderingContext2D, l: GLink): void {
  const { x: x1, y: y1 } = l.source;
  const { x: x2, y: y2 } = l.target;
  const bend = 0.12;
  ctx.moveTo(x1, y1);
  ctx.quadraticCurveTo((x1 + x2) / 2 - (y2 - y1) * bend, (y1 + y2) / 2 + (x2 - x1) * bend, x2, y2);
}

function drawTopics(ctx: CanvasRenderingContext2D, scene: Scene, theme: Theme, v: ViewState, k: number): { topic: GTopic; top: number; x: number }[] {
  const placed: { topic: GTopic; top: number; x: number }[] = [];
  for (const t of scene.topics) {
    if (t.members.length < 2) continue;
    const hull = hullPoints(t);
    if (!hull) continue;
    const dim = v.isolated !== null && v.isolated !== t.index ? 0.25 : activeNode(v) || v.matches ? 0.55 : 1;
    const colour = topicColour(theme, t.index);
    tracePath(ctx, hull);
    ctx.fillStyle = withAlpha(colour, 0.075 * dim);
    ctx.fill();
    ctx.lineWidth = 1.25 / k;
    ctx.strokeStyle = withAlpha(colour, 0.38 * dim);
    ctx.stroke();
    placed.push({ topic: t, top: Math.min(...hull.map((p) => p[1])), x: t.members.reduce((s, n) => s + n.x, 0) / t.members.length });
  }
  return placed;
}

function drawLinks(ctx: CanvasRenderingContext2D, scene: Scene, theme: Theme, v: ViewState, alpha: Map<GNode, number>, k: number): void {
  const active = activeNode(v);
  // Weakest first, so strong links sit on top
  const links = scene.links.filter((l) => l.strength >= v.minStrength).sort((a, b) => a.strength - b.strength);
  ctx.lineCap = 'round';
  for (const l of links) {
    const ends = Math.min(alpha.get(l.source) ?? 1, alpha.get(l.target) ?? 1);
    const touches = active && (l.source === active || l.target === active) && ends === 1;
    const a = touches ? 0.95 : (0.16 + 0.5 * l.strength) * ends;
    ctx.beginPath();
    traceLink(ctx, l);
    ctx.lineWidth = (0.8 + 2.6 * l.strength) / k;
    ctx.strokeStyle = withAlpha(l.inner ? topicColour(theme, l.source.topic) : theme.link, a);
    ctx.stroke();
  }
}

function drawNodes(ctx: CanvasRenderingContext2D, scene: Scene, theme: Theme, v: ViewState, alpha: Map<GNode, number>, k: number): void {
  for (const n of scene.nodes) {
    const a = alpha.get(n) ?? 1;
    ctx.globalAlpha = a;
    ctx.beginPath();
    ctx.arc(n.x, n.y, n.r, 0, Math.PI * 2);
    // Terms in no topic are hollow, so they read differently from topics past the third
    ctx.fillStyle = n.topic < 0 ? theme.surface : topicColour(theme, n.topic);
    ctx.fill();
    ctx.lineWidth = (n.topic < 0 ? 2 : 1.5) / k;
    ctx.strokeStyle = n.topic < 0 ? theme.neutral : theme.surface;
    ctx.stroke();
    if (n.pinned) {
      ctx.beginPath();
      ctx.arc(n.x, n.y, Math.min(3 / k, n.r * 0.4), 0, Math.PI * 2);
      ctx.fillStyle = theme.surface;
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;

  const ring = (n: GNode, gap: number, width: number, dash: number[]) => {
    ctx.beginPath();
    ctx.arc(n.x, n.y, n.r + gap / k, 0, Math.PI * 2);
    ctx.setLineDash(dash.map((d) => d / k));
    ctx.lineWidth = width / k;
    ctx.strokeStyle = theme.focus;
    ctx.stroke();
    ctx.setLineDash([]);
  };
  if (v.selected) {
    ctx.save();
    ctx.shadowColor = theme.focus;
    ctx.shadowBlur = 14 * v.dpr;
    ring(v.selected, 4, 2.5, []);
    ctx.restore();
  }
  if (v.keyboard && v.focus && v.focus !== v.selected) ring(v.focus, 5, 2, [4, 3]);
}

/** Labels in priority order, skipping any that would overlap one already placed. */
function drawLabels(ctx: CanvasRenderingContext2D, scene: Scene, theme: Theme, v: ViewState, alpha: Map<GNode, number>, topicTops: { topic: GTopic; top: number; x: number }[]): void {
  const t = v.transform;
  const taken: Rect[] = [];
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';

  // Topic names first: they name the coloured areas, so they win any overlap
  ctx.font = `600 ${TOPIC_SIZE}px ${theme.font}`;
  ctx.textAlign = 'left';
  for (const { topic, top, x } of topicTops) {
    const dim = v.isolated !== null && v.isolated !== topic.index ? 0.35 : 1;
    const w = ctx.measureText(topic.name).width + 14;
    const sx = t.applyX(x) - w / 2;
    const sy = t.applyY(top) - 9;
    const rect = { x: sx - 2, y: sy - 8, w: w + 4, h: 16 };
    if (taken.some((r) => overlaps(r, rect))) continue;
    taken.push(rect);
    ctx.globalAlpha = dim;
    ctx.beginPath();
    ctx.arc(sx + 4, sy, 4, 0, Math.PI * 2);
    ctx.fillStyle = topicColour(theme, topic.index);
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = theme.surface;
    ctx.strokeText(topic.name, sx + 14, sy);
    ctx.fillStyle = theme.muted;
    ctx.fillText(topic.name, sx + 14, sy);
  }
  ctx.globalAlpha = 1;

  const active = activeNode(v);
  const forced = new Set<GNode>([v.selected, active].filter((n): n is GNode => !!n));
  if (active) for (const l of active.links) if (l.strength >= v.minStrength) forced.add(otherEnd(l, active));
  for (const n of v.matches ?? []) forced.add(n);

  const byRank = [...scene.nodes].sort((a, b) => b.r - a.r || a.i - b.i);
  const overview = t.k < OVERVIEW_ZOOM;
  const order = [...[...forced].sort((a, b) => a.i - b.i), ...byRank.filter((n) => !forced.has(n))];
  let free = 0;
  ctx.textAlign = 'center';
  for (const n of order) {
    const isForced = forced.has(n);
    if (!isForced) {
      if (!v.labels || (overview && free >= OVERVIEW_LABELS)) continue;
      if ((alpha.get(n) ?? 1) < 1) continue;
    }
    const strong = n.i < 5 || isForced;
    ctx.font = `${strong ? 600 : 500} ${LABEL_SIZE}px ${theme.font}`;
    const w = ctx.measureText(n.word).width;
    const sx = t.applyX(n.x);
    const sy = t.applyY(n.y) + n.r * t.k + 4 + LABEL_SIZE / 2;
    const rect = { x: sx - w / 2 - 3, y: sy - LABEL_SIZE / 2 - 1, w: w + 6, h: LABEL_SIZE + 2 };
    if (rect.x + rect.w < 0 || rect.x > v.width || rect.y > v.height || rect.y + rect.h < 0) continue;
    if (!isForced && taken.some((r) => overlaps(r, rect))) continue;
    taken.push(rect);
    if (!isForced) free++;
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = theme.surface;
    ctx.strokeText(n.word, sx, sy);
    ctx.fillStyle = (alpha.get(n) ?? 1) < 1 ? theme.muted : theme.text;
    ctx.fillText(n.word, sx, sy);
  }
}

export function draw(ctx: CanvasRenderingContext2D, scene: Scene, theme: Theme, v: ViewState): void {
  const { transform: t, dpr } = v;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = theme.surface;
  ctx.fillRect(0, 0, v.width, v.height);
  ctx.setTransform(dpr * t.k, 0, 0, dpr * t.k, dpr * t.x, dpr * t.y);
  const alpha = emphasis(scene, v);
  const tops = drawTopics(ctx, scene, theme, v, t.k);
  drawLinks(ctx, scene, theme, v, alpha, t.k);
  drawNodes(ctx, scene, theme, v, alpha, t.k);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  drawLabels(ctx, scene, theme, v, alpha, tops);
}

/** Layout bounds of some nodes and their labels. */
export function bounds(nodes: GNode[]): { x0: number; y0: number; x1: number; y1: number } {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const n of nodes) {
    const half = Math.max(n.r + HULL_PAD, n.labelWidth / 2);
    x0 = Math.min(x0, n.x - half);
    x1 = Math.max(x1, n.x + half);
    y0 = Math.min(y0, n.y - n.r - HULL_PAD - 18);
    y1 = Math.max(y1, n.y + n.r + HULL_PAD + LABEL_SIZE);
  }
  return Number.isFinite(x0) ? { x0, y0, x1, y1 } : { x0: -50, y0: -50, x1: 50, y1: 50 };
}
