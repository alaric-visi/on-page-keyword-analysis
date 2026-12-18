/** Toasts and the run status shown in the loader and the panel footers. */
import { hostOf } from '../shared/format';
import { byId, el } from './dom';

export type ToastType = 'info' | 'success' | 'error';

export function showToast(message: string, type: ToastType = 'info'): void {
  const toast = el('div', `toast${type === 'info' ? '' : ` toast-${type}`}`, message);
  if (type === 'error') toast.setAttribute('role', 'alert');
  toast.addEventListener('click', () => toast.remove());
  byId('toast-container').appendChild(toast);
  setTimeout(() => {
    toast.classList.add('is-leaving');
    setTimeout(() => toast.remove(), 250);
  }, type === 'error' ? 9000 : 3500);
}

export async function copyText(text: string, success: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    showToast(success, 'success');
  } catch {
    showToast('Clipboard copy failed. Check browser permissions.', 'error');
  }
}

export type RunState = 'ready' | 'busy' | 'done' | 'failed';

const BADGE_TEXT: Record<RunState, string> = { ready: 'Ready', busy: 'Working…', done: 'Ready', failed: 'Last run failed' };

/** The stages of a run, in order. Each run shows the ones it goes through. */
export type Step = 'read' | 'fetch' | 'extract' | 'competitors' | 'analyse' | 'compare';

const STEP_LABELS: Record<Step, string> = {
  read: 'Reading text',
  fetch: 'Fetching page',
  extract: 'Extracting content',
  competitors: 'Fetching competitors',
  analyse: 'Analysing',
  compare: 'Comparing'
};

let runSteps: Step[] = [];

function renderSteps(current: Step): void {
  const at = runSteps.indexOf(current);
  byId('loader-steps').replaceChildren(
    ...runSteps.map((step, i) => {
      const li = el('li', `loader-step${i < at ? ' is-done' : i === at ? ' is-active' : ''}`);
      if (i === at) li.setAttribute('aria-current', 'step');
      const state = i < at ? 'done' : i === at ? 'in progress' : 'to do';
      li.append(el('span', 'loader-step-label', STEP_LABELS[step]), el('span', 'visually-hidden', `: ${state}`));
      return li;
    })
  );
}

/** Start the loader's step list for a run. */
export function startSteps(steps: Step[]): void {
  runSteps = steps;
  showFetches([]);
  setStep(steps[0]);
}

export type FetchState = 'waiting' | 'fetching' | 'done' | 'failed';

/** A page being fetched alongside others, shown as a chip under the loader's steps. */
export interface FetchItem {
  label: string;
  url: string;
  state: FetchState;
  /** Why it failed. */
  error?: string;
}

const FETCH_STATE_TEXT: Record<FetchState, string> = { waiting: 'waiting', fetching: 'fetching', done: 'fetched', failed: 'couldn’t be fetched' };

/** The pages fetched in parallel and where each one is; an empty list hides them. */
export function showFetches(items: FetchItem[]): void {
  const list = byId('loader-fetches');
  list.hidden = !items.length;
  list.replaceChildren(
    ...items.map((item) => {
      const li = el('li', 'fetch-chip');
      li.dataset.state = item.state;
      li.title = item.error ? `${item.url}\n${item.error}` : item.url;
      const icon = el('span', 'fetch-icon');
      icon.setAttribute('aria-hidden', 'true');
      li.append(icon, el('span', 'fetch-label', item.label), el('span', 'fetch-host', hostOf(item.url)), el('span', 'visually-hidden', `: ${FETCH_STATE_TEXT[item.state]}`));
      return li;
    })
  );
}

/** Move the loader to a step; `detail` replaces the step's own wording in the status line. */
export function setStep(step: Step, detail?: string): void {
  if (!runSteps.includes(step)) runSteps = [...runSteps, step];
  renderSteps(step);
  byId('loader-status').textContent = detail ?? `${STEP_LABELS[step]}…`;
}

/** The input panel's status badge and the results panel's footer. */
export function setRunState(runState: RunState): void {
  const badge = byId('api-status-text');
  badge.textContent = BADGE_TEXT[runState];
  badge.closest<HTMLElement>('.status-badge')?.setAttribute('data-state', runState);
  if (runState === 'busy') byId('footer-status-name').textContent = 'Analysing…';
  else if (runState === 'failed') byId('footer-status-name').textContent = 'Failed; showing the last results';
}
