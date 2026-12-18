/**
 * The interactive term graph: d3-force lays it out, d3-zoom and d3-drag handle the pointer,
 * and the renderer draws it on our own canvas.
 *
 * Inline on the page, scrolling and one-finger swipes still move the page: zooming needs a
 * pinch, ⌘/Ctrl + scroll or the toolbar. Expanded to fill the window, the graph takes every gesture.
 */
import type { Simulation } from 'd3-force';
import { drag } from 'd3-drag';
import { select } from 'd3-selection';
import 'd3-transition';
import { zoom, zoomIdentity, type ZoomBehavior, type ZoomTransform } from 'd3-zoom';
import type { Term, TermGraph, TermSet } from '../../core';
import { capitalise, clamp, fmt, plural } from '../../shared/format';
import { byId, downloadBlob, el, isMac, prefersReducedMotion } from '../dom';
import { createLayout, STATIC_TICKS } from './layout';
import { buildScene, otherEnd, type GLink, type GNode, type Scene } from './model';
import { readTheme, topicColour, type Theme } from './palette';
import { bounds, draw, nodeAt, type ViewState } from './renderer';

const MIN_ZOOM = 0.2;
const MAX_ZOOM = 4;
const ZOOM_STEP = 1.4;
const FIT_MAX = 1.5;
const MOVE_MS = 350;
const DOUBLE_TAP_MS = 400;
const TOP_LINKS = 4;
const FIT_PAD = 20;
/** How far (as a log ratio) the canvas shape may drift from the layout's before laying out again. */
const RESHAPE = 0.5;

type Direction = 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown';

interface DragSubject {
  node: GNode;
  x: number;
  y: number;
}

export interface GraphViewOptions {
  /** A term was chosen (click, tap, Enter, or the search box). */
  onSelect: (index: number) => void;
  /** File name for the PNG export, without the extension. */
  fileName: () => string;
  /** What the graph shows, for the PNG export's caption: the page and the term set. */
  caption: () => string;
}

/** How a term's counts read in the tooltip and announcements, per term set. */
function describeTerm(n: GNode, set: TermSet, showIntent: boolean): string[] {
  const out: string[] = [];
  if (set === 'related') out.push(`${plural(n.freq, 'use')} near the top keywords`, `${n.lift}× more likely there than by chance`);
  else if (set === 'entities') out.push(plural(n.freq, 'mention'));
  else out.push(`Used ${plural(n.freq, 'time')}${typeof n.density === 'number' ? `, ${n.density.toFixed(2)}% of words` : ''}`);
  if (n.forms && n.forms.length > 1) out.push(`Also: ${n.forms.slice(1, 4).join(', ')}`);
  if (showIntent && n.intent) out.push(`${capitalise(n.intent)} intent signal`);
  return out;
}

export class GraphView {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly frame: HTMLElement;
  private readonly tooltip: HTMLElement;
  private readonly zoom: ZoomBehavior<HTMLCanvasElement, unknown>;
  private theme: Theme;
  private scene: Scene | null = null;
  private sim: Simulation<GNode, GLink> | null = null;
  private source: { terms: Term[]; graph: TermGraph } | null = null;
  private set: TermSet = 'frequency';
  private showIntent = false;
  private visible = false;
  private needsFit = true;
  private drawQueued = false;
  private dragging: GNode | null = null;
  private lastTap: { node: GNode; time: number } | null = null;
  private hintTimer = 0;
  /** Where an animated zoom is going, while it's under way. */
  private heading: ZoomTransform | null = null;
  /** Width ÷ height the current layout was shaped for. */
  private layoutAspect = 1.6;
  private readonly view: ViewState = {
    transform: zoomIdentity,
    width: 0,
    height: 0,
    dpr: 1,
    hover: null,
    selected: null,
    focus: null,
    keyboard: false,
    isolated: null,
    matches: null,
    minStrength: 0,
    labels: true
  };

  constructor(
    private readonly root: HTMLElement,
    private readonly options: GraphViewOptions
  ) {
    this.canvas = byId<HTMLCanvasElement>('graph-canvas');
    this.frame = byId('graph-frame');
    this.tooltip = byId('graph-tooltip');
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas is not supported');
    this.ctx = ctx;
    this.theme = readTheme(this.frame);

    this.zoom = zoom<HTMLCanvasElement, unknown>()
      .scaleExtent([MIN_ZOOM, MAX_ZOOM])
      .filter((event: Event) => this.allowZoom(event))
      .on('zoom', (event: { transform: ZoomTransform }) => {
        this.view.transform = event.transform;
        this.requestDraw();
      });

    const dragNodes = drag<HTMLCanvasElement, unknown, DragSubject | undefined>()
      .container(this.canvas)
      .filter((event: MouseEvent) => !event.ctrlKey && !event.button)
      .subject((event: { x: number; y: number }) => {
        const node = this.nodeAtScreen(event.x, event.y);
        const t = this.view.transform;
        return node ? { node, x: t.applyX(node.x), y: t.applyY(node.y) } : undefined;
      })
      .on('start', () => this.hideTooltip())
      .on('drag', (event: { subject: DragSubject; x: number; y: number }) => this.dragTo(event.subject.node, event.x, event.y))
      .on('end', (event: { subject: DragSubject }) => this.dragEnd(event.subject.node));

    // Drag first: grabbing a node must not pan the view
    select(this.canvas).call(dragNodes).call(this.zoom);
    // d3-drag sets touch-action: none, which would stop a swipe over the graph scrolling the page
    this.canvas.style.removeProperty('touch-action');
    this.bindPointer();
    this.bindKeyboard();
    this.bindControls();
    new ResizeObserver(() => this.resize()).observe(this.canvas);
  }

  // --- Data --------------------------------------------------------------------------

  setData(terms: Term[], graph: TermGraph, set: TermSet, showIntent: boolean): void {
    this.set = set;
    this.showIntent = showIntent;
    if (this.source?.terms === terms && this.source.graph === graph) {
      this.renderSide();
      return;
    }
    this.source = { terms, graph };
    this.theme = readTheme(this.frame);
    this.layout(this.scene);
  }

  /** Build the scene and settle its layout at once: the graph appears in place, not flying in. */
  private layout(previous: Scene | null): void {
    if (!this.source) return;
    const { terms, graph } = this.source;
    this.ctx.font = `500 12px ${this.theme.font}`;
    this.sim?.stop();
    // Shape the layout like the canvas; while hidden, guess from the last size seen
    const { clientWidth: w, clientHeight: h } = this.canvas;
    const aspect = w && h ? w / h : this.view.width ? this.view.width / this.view.height : 1.6;
    this.layoutAspect = aspect;
    const scene = buildScene(terms, graph, (word) => this.ctx.measureText(word).width, previous, aspect);
    this.scene = scene;
    this.sim = createLayout(scene).on('tick', () => this.requestDraw());
    this.sim.tick(STATIC_TICKS);

    const byKey = (n: GNode | null) => (n ? scene.nodes.find((m) => m.key === n.key) ?? null : null);
    const v = this.view;
    v.hover = null;
    v.focus = byKey(v.focus);
    v.selected = byKey(v.selected);
    v.isolated = null;
    this.applySearch();
    this.needsFit = true;
    if (this.visible) this.fit(false);
    this.renderSide();
    this.requestDraw();
  }

  setSelected(key: string | null): void {
    this.view.selected = key ? this.scene?.nodes.find((n) => n.key === key) ?? null : null;
    this.requestDraw();
  }

  // --- Visibility --------------------------------------------------------------------

  show(): void {
    this.visible = true;
    this.resize();
    this.resume();
  }

  hide(): void {
    this.visible = false;
    this.pause();
    this.hideTooltip();
  }

  pause(): void {
    this.sim?.stop();
  }

  resume(): void {
    if (this.visible && this.sim && this.sim.alpha() > this.sim.alphaMin() && !prefersReducedMotion()) this.sim.restart();
  }

  private resize(): void {
    const width = this.canvas.clientWidth;
    const height = this.canvas.clientHeight;
    if (!this.visible || !width || !height) return;
    const dpr = window.devicePixelRatio || 1;
    const v = this.view;
    if (width === v.width && height === v.height && dpr === v.dpr && !this.needsFit) return;
    Object.assign(v, { width, height, dpr });
    this.canvas.width = Math.round(width * dpr);
    this.canvas.height = Math.round(height * dpr);
    // A very different shape (a phone, a rotated screen) gets a layout of its own, unless terms are pinned
    const reshaped = Math.abs(Math.log(width / height / this.layoutAspect)) > RESHAPE;
    if (reshaped && this.scene && !this.scene.nodes.some((n) => n.pinned)) this.layout(null);
    else if (this.needsFit) this.fit(false);
    this.requestDraw();
  }

  /** Room the toolbar takes along the top of the canvas, when it floats over it. */
  private toolbarSpace(): number {
    const tools = this.root.querySelector<HTMLElement>('.graph-tools');
    if (!tools || getComputedStyle(tools).position !== 'absolute') return FIT_PAD;
    return tools.offsetTop + tools.offsetHeight + 6;
  }

  // --- Drawing -----------------------------------------------------------------------

  private requestDraw(): void {
    if (!this.visible || this.drawQueued) return;
    this.drawQueued = true;
    requestAnimationFrame(() => {
      this.drawQueued = false;
      this.render();
    });
  }

  private render(): void {
    if (!this.scene || !this.view.width) return;
    draw(this.ctx, this.scene, this.theme, this.view);
    const shown = this.dragging ? null : this.view.hover ?? (this.view.keyboard ? this.view.focus : null);
    if (shown) this.showTooltip(shown);
    else this.hideTooltip();
  }

  // --- Zoom --------------------------------------------------------------------------

  private get motionMs(): number {
    return prefersReducedMotion() ? 0 : MOVE_MS;
  }

  private moveTo(t: ZoomTransform, animate = true): void {
    const target = select(this.canvas);
    this.heading = t;
    if (animate && this.motionMs) {
      target
        .transition()
        .duration(this.motionMs)
        .call(this.zoom.transform, t)
        .on('end interrupt', () => {
          if (this.heading === t) this.heading = null;
        });
    } else {
      target.call(this.zoom.transform, t);
      this.heading = null;
    }
  }

  /** Zoom about the frame's centre. Repeated presses build on where the last one was heading. */
  private zoomBy(factor: number): void {
    const base = this.heading ?? this.view.transform;
    const cx = this.view.width / 2;
    const cy = this.view.height / 2;
    const [x, y] = base.invert([cx, cy]);
    const k = clamp(base.k * factor, MIN_ZOOM, MAX_ZOOM);
    this.moveTo(zoomIdentity.translate(cx, cy).scale(k).translate(-x, -y));
  }

  /** A transform that fits some nodes (all by default) in a width × height area, `top` pixels down. */
  private fitTransform(width: number, height: number, nodes = this.scene?.nodes ?? [], top = FIT_PAD): ZoomTransform {
    if (!nodes.length) return zoomIdentity;
    const b = bounds(nodes);
    const pad = FIT_PAD;
    const k = clamp(Math.min((width - pad * 2) / (b.x1 - b.x0), (height - pad - top) / (b.y1 - b.y0)), MIN_ZOOM, FIT_MAX);
    return zoomIdentity
      .translate(width / 2, top + (height - pad - top) / 2)
      .scale(k)
      .translate(-(b.x0 + b.x1) / 2, -(b.y0 + b.y1) / 2);
  }

  fit(animate = true, nodes?: GNode[]): void {
    if (!this.view.width) return;
    this.needsFit = false;
    // On screen, keep clear of the toolbar along the top edge
    this.moveTo(this.fitTransform(this.view.width, this.view.height, nodes, this.toolbarSpace()), animate);
  }

  /** Bring a node into view, and close enough to read when asked. */
  private reveal(n: GNode, zoomIn: boolean): void {
    const t = this.view.transform;
    const k = zoomIn ? Math.max(t.k, 1.1) : t.k;
    const sx = t.applyX(n.x);
    const sy = t.applyY(n.y);
    const margin = 60;
    if (k === t.k && sx > margin && sx < this.view.width - margin && sy > margin && sy < this.view.height - margin) return;
    this.moveTo(zoomIdentity.translate(this.view.width / 2, this.view.height / 2).scale(k).translate(-n.x, -n.y));
  }

  /** Which gestures zoom and pan: inline on the page, only deliberate ones. */
  private allowZoom(event: Event): boolean {
    const expanded = this.isExpanded();
    if (event.type === 'wheel') {
      const e = event as WheelEvent;
      // Trackpad pinches arrive as wheel events with ctrlKey set
      if (expanded || e.ctrlKey || e.metaKey) return true;
      this.flashHint();
      return false;
    }
    if (event.type === 'touchstart') return expanded || (event as TouchEvent).touches.length >= 2;
    if (event.type === 'dblclick') {
      const e = event as MouseEvent;
      return !this.nodeAtScreen(e.offsetX, e.offsetY);
    }
    const e = event as MouseEvent;
    return !e.ctrlKey && !e.button;
  }

  private flashHint(): void {
    const hint = byId('graph-zoom-hint');
    hint.textContent = `Hold ${isMac() ? '⌘' : 'Ctrl'} and scroll, or pinch, to zoom`;
    hint.classList.add('visible');
    clearTimeout(this.hintTimer);
    this.hintTimer = window.setTimeout(() => hint.classList.remove('visible'), 1400);
  }

  // --- Pointer -----------------------------------------------------------------------

  private nodeAtScreen(x: number, y: number): GNode | null {
    if (!this.scene) return null;
    const [lx, ly] = this.view.transform.invert([x, y]);
    return nodeAt(this.scene, lx, ly, this.view.transform.k);
  }

  private bindPointer(): void {
    const canvas = this.canvas;
    canvas.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch' || this.dragging) return;
      const node = this.nodeAtScreen(e.offsetX, e.offsetY);
      canvas.classList.toggle('over-node', !!node);
      if (node !== this.view.hover) {
        this.view.hover = node;
        this.requestDraw();
      }
    });
    canvas.addEventListener('pointerleave', () => {
      if (this.dragging || !this.view.hover) return;
      this.view.hover = null;
      canvas.classList.remove('over-node');
      this.requestDraw();
    });
    // A click or tap opens the term in context; a second one soon after unpins it
    canvas.addEventListener('click', (e) => {
      const node = this.nodeAtScreen(e.offsetX, e.offsetY);
      if (!node) return;
      const now = performance.now();
      if (this.lastTap?.node === node && now - this.lastTap.time < DOUBLE_TAP_MS && node.pinned) {
        this.unpin(node);
        this.lastTap = null;
        return;
      }
      this.lastTap = { node, time: now };
      this.view.focus = node;
      this.options.onSelect(node.i);
    });
  }

  private dragTo(node: GNode, x: number, y: number): void {
    // Keep the term inside the frame, so it can't be pinned out of sight
    const [lx, ly] = this.view.transform.invert([clamp(x, 8, this.view.width - 8), clamp(y, 8, this.view.height - 8)]);
    if (!this.dragging) {
      this.dragging = node;
      this.canvas.classList.add('grabbing');
      if (!prefersReducedMotion()) this.sim?.alphaTarget(0.25).restart();
    }
    node.fx = node.x = lx;
    node.fy = node.y = ly;
    this.requestDraw();
  }

  private dragEnd(node: GNode): void {
    if (this.dragging !== node) return;
    this.dragging = null;
    this.canvas.classList.remove('grabbing');
    node.pinned = true;
    this.lastTap = null;
    this.settle();
  }

  private unpin(node: GNode): void {
    node.pinned = false;
    node.fx = node.fy = undefined;
    this.settle(0.3);
  }

  /** Let the layout respond to a change: animated, or at once when motion is reduced. */
  private settle(heat = 0): void {
    const sim = this.sim;
    if (!sim) return;
    sim.alphaTarget(0);
    if (prefersReducedMotion()) {
      sim.alpha(Math.max(sim.alpha(), heat, 0.3)).stop();
      sim.tick(80);
    } else if (heat) sim.alpha(Math.max(sim.alpha(), heat)).restart();
    this.requestDraw();
  }

  // --- Keyboard ----------------------------------------------------------------------

  private bindKeyboard(): void {
    const canvas = this.canvas;
    // A click focuses the canvas too; only keyboard focus shows the focused term
    canvas.addEventListener('focus', () => {
      if (!canvas.matches(':focus-visible')) return;
      const nodes = this.scene?.nodes ?? [];
      this.view.keyboard = true;
      if (!this.view.focus) this.view.focus = this.view.selected ?? nodes[0] ?? null;
      if (this.view.focus) this.announce(this.view.focus);
      this.requestDraw();
    });
    canvas.addEventListener('blur', () => {
      this.view.keyboard = false;
      this.requestDraw();
    });
    canvas.addEventListener('keydown', (e) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      this.view.keyboard = true;
      const focus = this.view.focus;
      switch (e.key) {
        case 'ArrowLeft':
        case 'ArrowRight':
        case 'ArrowUp':
        case 'ArrowDown': {
          const next = focus ? this.neighbourIn(focus, e.key) : this.scene?.nodes[0];
          if (next) this.focusNode(next);
          break;
        }
        case 'Enter':
        case ' ':
          if (focus) this.options.onSelect(focus.i);
          break;
        case 'Escape':
          if (this.view.isolated !== null) this.isolate(null);
          else if (this.view.matches) this.clearSearch();
          else return;
          break;
        case '+':
        case '=':
          this.zoomBy(ZOOM_STEP);
          break;
        case '-':
          this.zoomBy(1 / ZOOM_STEP);
          break;
        case '0':
          this.fit();
          break;
        default:
          return;
      }
      e.preventDefault();
    });
  }

  private focusNode(n: GNode, zoomIn = false): void {
    this.view.focus = n;
    this.reveal(n, zoomIn);
    this.announce(n);
    this.requestDraw();
  }

  /** The nearest node in an arrow's direction, on screen. */
  private neighbourIn(from: GNode, dir: Direction): GNode | null {
    const t = this.view.transform;
    const fx = t.applyX(from.x);
    const fy = t.applyY(from.y);
    let best: GNode | null = null;
    let bestScore = Infinity;
    for (const n of this.scene?.nodes ?? []) {
      if (n === from) continue;
      const dx = t.applyX(n.x) - fx;
      const dy = t.applyY(n.y) - fy;
      const ahead = dir === 'ArrowRight' ? dx : dir === 'ArrowLeft' ? -dx : dir === 'ArrowDown' ? dy : -dy;
      const aside = dir === 'ArrowRight' || dir === 'ArrowLeft' ? Math.abs(dy) : Math.abs(dx);
      if (ahead <= 1) continue;
      const score = ahead + aside * 2;
      if (score < bestScore) {
        best = n;
        bestScore = score;
      }
    }
    return best;
  }

  /** A sentence about a term for screen readers. */
  private announce(n: GNode): void {
    const topic = this.scene?.topics[n.topic];
    const linked = n.links.slice(0, TOP_LINKS).map((l) => otherEnd(l, n).word);
    const parts = [n.word, ...describeTerm(n, this.set, this.showIntent)];
    parts.push(topic ? `Topic: ${topic.name}` : 'Not in a topic');
    if (linked.length) parts.push(`Linked to ${linked.join(', ')}`);
    byId('graph-live').textContent = `${parts.join('. ')}.`;
  }

  // --- Tooltip -----------------------------------------------------------------------

  private showTooltip(n: GNode): void {
    const tip = this.tooltip;
    const topic = this.scene?.topics[n.topic];
    const rows: Node[] = [el('div', 'tooltip-title', n.word)];
    for (const line of describeTerm(n, this.set, this.showIntent)) rows.push(el('div', 'tooltip-row', line));
    const topicRow = el('div', 'tooltip-row tooltip-topic');
    const dot = el('span', 'tooltip-swatch');
    dot.style.background = n.topic >= 0 ? topicColour(this.theme, n.topic) : 'transparent';
    if (n.topic < 0) dot.classList.add('hollow');
    topicRow.append(dot, topic ? topic.name : 'Not in a topic');
    rows.push(topicRow);
    const linked = n.links.filter((l) => l.strength >= this.view.minStrength).slice(0, TOP_LINKS);
    if (linked.length) rows.push(el('div', 'tooltip-row', `Linked: ${linked.map((l) => otherEnd(l, n).word).join(', ')}`));
    rows.push(el('div', 'tooltip-hint', n.pinned ? 'Pinned · double-click to release' : 'Click for context · drag to pin'));
    tip.replaceChildren(...rows);
    tip.hidden = false;

    const t = this.view.transform;
    const x = t.applyX(n.x);
    const top = t.applyY(n.y) - n.r * t.k - 10;
    const below = top - tip.offsetHeight < 4;
    const half = tip.offsetWidth / 2;
    tip.classList.toggle('below', below);
    tip.style.left = `${clamp(x, half + 6, Math.max(half + 6, this.view.width - half - 6))}px`;
    tip.style.top = `${below ? t.applyY(n.y) + n.r * t.k + 10 : top}px`;
  }

  private hideTooltip(): void {
    this.tooltip.hidden = true;
  }

  // --- Controls ----------------------------------------------------------------------

  private bindControls(): void {
    const actions: Record<string, (btn: HTMLElement) => void> = {
      'zoom-in': () => this.zoomBy(ZOOM_STEP),
      'zoom-out': () => this.zoomBy(1 / ZOOM_STEP),
      fit: () => this.fit(),
      reset: () => this.resetLayout(),
      labels: (btn) => {
        this.view.labels = !this.view.labels;
        btn.setAttribute('aria-pressed', String(!this.view.labels));
        this.requestDraw();
      },
      expand: () => this.toggleExpanded(),
      export: () => this.exportPng()
    };
    for (const btn of this.root.querySelectorAll<HTMLElement>('[data-graph-action]')) {
      btn.addEventListener('click', () => actions[btn.dataset.graphAction ?? '']?.(btn));
    }

    const search = byId<HTMLInputElement>('graph-search');
    search.addEventListener('input', () => {
      this.applySearch();
      this.requestDraw();
    });
    search.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && search.value) {
        e.preventDefault();
        this.clearSearch();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const best = this.bestMatch(search.value);
        if (best) {
          this.focusNode(best, true);
          this.options.onSelect(best.i);
        }
      }
    });

    const strength = byId<HTMLInputElement>('graph-strength');
    strength.addEventListener('input', () => {
      this.view.minStrength = Number(strength.value);
      this.renderStats();
      this.requestDraw();
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.isExpanded() && !e.defaultPrevented) this.toggleExpanded();
    });
  }

  private applySearch(): void {
    const q = byId<HTMLInputElement>('graph-search').value.trim().toLowerCase();
    this.view.matches = q && this.scene ? new Set(this.scene.nodes.filter((n) => n.word.toLowerCase().includes(q))) : null;
    const count = this.view.matches?.size;
    byId('graph-search-count').textContent = q ? (count ? plural(count, 'match', 'matches') : 'No match') : '';
  }

  private bestMatch(query: string): GNode | null {
    const q = query.trim().toLowerCase();
    const nodes = this.scene?.nodes ?? [];
    if (!q) return null;
    return nodes.find((n) => n.word.toLowerCase() === q) ?? nodes.find((n) => n.word.toLowerCase().startsWith(q)) ?? nodes.find((n) => n.word.toLowerCase().includes(q)) ?? null;
  }

  private clearSearch(): void {
    byId<HTMLInputElement>('graph-search').value = '';
    this.applySearch();
    this.requestDraw();
  }

  /** Show one topic on its own and zoom to it; choosing it again shows them all. */
  private isolate(topic: number | null): void {
    this.view.isolated = this.view.isolated === topic ? null : topic;
    const members = this.view.isolated === null ? undefined : this.scene?.topics[this.view.isolated]?.members;
    this.fit(true, members);
    this.renderLegend();
    this.requestDraw();
  }

  /** Release every pinned term and lay the graph out afresh. */
  private resetLayout(): void {
    for (const n of this.scene?.nodes ?? []) n.pinned = false;
    this.layout(null);
  }

  // --- Expanded view ---------------------------------------------------------------

  /** Whether the graph fills the window. Element full screen is left out: embedded pages often can't use it. */
  private isExpanded(): boolean {
    return this.root.classList.contains('is-expanded');
  }

  private toggleExpanded(): void {
    const expanded = !this.isExpanded();
    this.root.classList.toggle('is-expanded', expanded);
    document.body.classList.toggle('graph-expanded', expanded);
    const btn = this.root.querySelector<HTMLElement>('[data-graph-action="expand"]');
    if (btn) {
      btn.setAttribute('aria-pressed', String(expanded));
      btn.setAttribute('aria-label', expanded ? 'Close the expanded graph' : 'Expand the graph');
      btn.title = expanded ? 'Close (Esc)' : 'Expand to fill the window';
    }
    this.needsFit = true;
    requestAnimationFrame(() => this.resize());
  }

  // --- Export ------------------------------------------------------------------------

  /** Download a PNG of the whole graph at twice screen resolution, with a caption. */
  exportPng(): void {
    this.renderImage(1200)?.toBlob((blob) => {
      if (blob) downloadBlob(`${this.options.fileName()}.png`, blob);
    }, 'image/png');
  }

  /** The whole graph as a PNG data URL, e.g. for the printed report; null before there's a graph. */
  snapshot(width = 1000): string | null {
    return this.renderImage(width)?.toDataURL('image/png') ?? null;
  }

  /** The whole graph fitted to a new canvas `width` wide (drawn at twice that), with a caption strip. Works while hidden. */
  private renderImage(width: number): HTMLCanvasElement | null {
    if (!this.scene?.nodes.length) return null;
    const aspect = this.view.width && this.view.height ? this.view.width / this.view.height : this.layoutAspect;
    const height = Math.round(width * clamp(1 / aspect, 0.5, 1));
    const caption = 36;
    const scale = 2;
    const canvas = document.createElement('canvas');
    canvas.width = width * scale;
    canvas.height = (height + caption) * scale;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    draw(ctx, this.scene, this.theme, {
      ...this.view,
      transform: this.fitTransform(width, height),
      width,
      height,
      dpr: scale,
      hover: null,
      focus: null,
      matches: null
    });
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.fillStyle = this.theme.surface;
    ctx.fillRect(0, height, width, caption);
    ctx.fillStyle = this.theme.muted;
    ctx.font = `500 13px ${this.theme.font}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText([this.options.caption(), this.statsText()].filter(Boolean).join(' · '), 20, height + caption / 2);
    return canvas;
  }

  // --- Legend, stats and the text alternative ----------------------------------------

  private renderSide(): void {
    this.renderLegend();
    this.renderStats();
    this.renderSummary();
    const list = byId('graph-terms');
    list.replaceChildren(...(this.scene?.nodes ?? []).map((n) => Object.assign(el('option'), { value: n.word })));
  }

  private renderLegend(): void {
    const scene = this.scene;
    const legend = byId('cluster-legend');
    if (!scene) return legend.replaceChildren();
    const items: HTMLElement[] = scene.topics.map((t) => {
      const swatch = el('span', 'cluster-swatch');
      swatch.style.background = topicColour(this.theme, t.index);
      swatch.setAttribute('aria-hidden', 'true');
      const btn = el('button', 'legend-topic');
      btn.type = 'button';
      btn.setAttribute('aria-pressed', String(this.view.isolated === t.index));
      btn.setAttribute('aria-label', `${t.name}: ${plural(t.members.length, 'term')}. Show only this topic`);
      btn.title = this.view.isolated === t.index ? 'Show every topic' : 'Show only this topic';
      btn.append(swatch, el('span', 'legend-name', t.name), el('span', 'legend-count', fmt(t.members.length)));
      btn.addEventListener('click', () => this.isolate(t.index));
      const li = el('li');
      li.appendChild(btn);
      return li;
    });
    if (scene.loose.length) {
      const li = el('li', 'legend-loose');
      const swatch = el('span', 'cluster-swatch hollow');
      swatch.setAttribute('aria-hidden', 'true');
      li.append(swatch, el('span', 'legend-name', 'Not in a topic'), el('span', 'legend-count', fmt(scene.loose.length)));
      items.push(li);
    }
    if (!scene.topics.length) items.unshift(el('li', 'legend-empty', 'No topics: too few terms share sentences.'));
    legend.replaceChildren(...items);
  }

  private statsText(): string {
    const scene = this.scene;
    if (!scene) return '';
    const shown = scene.links.filter((l) => l.strength >= this.view.minStrength).length;
    const hidden = scene.links.length - shown;
    const parts = [plural(scene.nodes.length, 'term'), plural(shown, 'link'), plural(scene.topics.length, 'topic')];
    return `${parts.join(' · ')}${hidden ? ` (${plural(hidden, 'weaker link')} hidden)` : ''}`;
  }

  private renderStats(): void {
    byId('graph-stats').textContent = this.statsText();
    byId('graph-strength-value').textContent = this.view.minStrength ? `≥ ${this.view.minStrength.toFixed(2)}` : 'All';
  }

  private renderSummary(): void {
    const scene = this.scene;
    if (!scene) return;
    this.canvas.setAttribute('aria-label', `Graph of ${plural(scene.nodes.length, 'term')} in ${plural(scene.topics.length, 'topic')}. Use the arrow keys to move between terms.`);
    const topics = scene.topics.map((t, i) => `Topic ${i + 1}, ${t.name}: ${t.members.map((n) => n.word).join(', ')}`);
    if (scene.loose.length) topics.push(`Not in a topic: ${scene.loose.map((n) => n.word).join(', ')}`);
    byId('graph-summary').textContent = `Terms linked by the sentences they share. ${topics.join('. ')}. The table view lists the same terms.`;
  }
}
