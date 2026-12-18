/** Split view: the source and results panels, the view switch, and the draggable divider.
 *  The workspace's data-view attribute and --split property drive the CSS; narrow screens show one panel at a time. */
import { clamp } from '../shared/format';
import { byId, pressSegment } from './dom';

export type ViewMode = 'split' | 'input' | 'output';

const DEFAULT_SPLIT = 38;
const MIN_SPLIT = 22;
const MAX_SPLIT = 75;
/** At or below this width the panels stack and the view switch moves to the bottom (matches the CSS). */
const NARROW = '(max-width: 900px)';

let viewMode: ViewMode = 'split';
let splitPercent = DEFAULT_SPLIT;
/** True when a narrow screen chose the panel, so widening again returns to the split view. */
let narrowChose = false;
/** On narrow screens the page scrolls; each panel keeps its own place. */
const scrollMemory: Partial<Record<ViewMode, number>> = {};

const narrow = matchMedia(NARROW);
const workspace = () => byId('workspace');
const viewButtons = () => [byId('view-split-btn'), byId('view-input-btn'), byId('view-output-btn')];
const hasResults = () => !byId('results-container').hidden;

function applySplit(percent: number): void {
  splitPercent = clamp(percent, MIN_SPLIT, MAX_SPLIT);
  const resizer = byId('split-resizer');
  resizer.setAttribute('aria-valuenow', String(Math.round(splitPercent)));
  resizer.setAttribute('aria-valuetext', `Source panel ${Math.round(splitPercent)}% wide`);
  workspace().style.setProperty('--split', `${splitPercent}%`);
}

function showView(mode: ViewMode): void {
  const page = document.scrollingElement;
  if (narrow.matches && page && mode !== viewMode) scrollMemory[viewMode] = page.scrollTop;
  const changed = mode !== viewMode;
  viewMode = mode;
  workspace().dataset.view = mode;
  pressSegment(viewButtons(), 'view', mode);
  if (narrow.matches && page && changed) page.scrollTop = scrollMemory[mode] ?? 0;
}

export function setViewMode(mode: ViewMode): void {
  narrowChose = false;
  // Split isn't offered on narrow screens; stacking both panels is what it would mean there
  showView(narrow.matches && mode === 'split' ? (hasResults() ? 'output' : 'input') : mode);
  if (narrow.matches) narrowChose = true;
}

/** On narrow screens, show the results once there are some. */
export function revealResults(): void {
  if (narrow.matches) {
    showView('output');
    narrowChose = true;
  }
}

/** Narrow screens show one panel; returning to a wide screen restores the split view if the narrow one chose. */
function fitToWidth(): void {
  if (narrow.matches && viewMode === 'split') {
    showView(hasResults() ? 'output' : 'input');
    narrowChose = true;
  } else if (!narrow.matches && narrowChose) {
    narrowChose = false;
    showView('split');
  }
}

function initResizer(): void {
  const resizer = byId('split-resizer');
  let dragging = false;

  resizer.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    dragging = true;
    resizer.classList.add('is-resizing');
    document.body.classList.add('is-resizing');
    resizer.setPointerCapture(e.pointerId);
  });
  resizer.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const rect = workspace().getBoundingClientRect();
    applySplit(((e.clientX - rect.left) / rect.width) * 100);
  });
  const stop = (e: PointerEvent) => {
    if (!dragging) return;
    dragging = false;
    resizer.classList.remove('is-resizing');
    document.body.classList.remove('is-resizing');
    if (resizer.hasPointerCapture(e.pointerId)) resizer.releasePointerCapture(e.pointerId);
  };
  resizer.addEventListener('pointerup', stop);
  resizer.addEventListener('pointercancel', stop);
  resizer.addEventListener('dblclick', () => applySplit(DEFAULT_SPLIT));

  const keys: Record<string, (step: number) => number> = {
    ArrowLeft: (step) => splitPercent - step,
    ArrowDown: (step) => splitPercent - step,
    ArrowRight: (step) => splitPercent + step,
    ArrowUp: (step) => splitPercent + step,
    Home: () => MIN_SPLIT,
    End: () => MAX_SPLIT,
    Enter: () => DEFAULT_SPLIT
  };
  resizer.addEventListener('keydown', (e) => {
    const next = keys[e.key];
    if (!next) return;
    e.preventDefault();
    applySplit(next(e.shiftKey ? 10 : 2));
  });
}

export function initLayout(): void {
  for (const mode of ['split', 'input', 'output'] as const) {
    byId(`view-${mode}-btn`).addEventListener('click', () => setViewMode(mode));
  }
  initResizer();
  applySplit(splitPercent);
  showView(viewMode);
  fitToWidth();
  narrow.addEventListener('change', fitToWidth);
}
