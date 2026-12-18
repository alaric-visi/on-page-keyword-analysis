/** Recent URL analyses, kept in localStorage as link parameters so each can be re-run. */
import { validateUrl } from '../core';
import { hostOf, plural } from '../shared/format';
import { byId, el } from './dom';
import { scoreBand } from './render/score';

const HISTORY_KEY = 'keyword-analyser:history:v1';
const MAX_HISTORY = 12;

export interface HistoryEntry {
  /** Link parameters that re-run the analysis. */
  params: string;
  url: string;
  title: string;
  score: number;
  competitors: number;
  target: string;
  /** ISO date and time. */
  at: string;
  /** The last run of the same page and target before this one. */
  previous?: PreviousRun;
}

export interface PreviousRun {
  score: number;
  at: string;
}

/** The page's URL in one standard form, so "Example.com/a" and "https://example.com/a" match. */
const pageKey = (url: string): string => {
  const check = validateUrl(url);
  return check.valid ? check.url : url.trim();
};

/** The most recent earlier run of this page with this target keyword, if there is one. */
export function previousRun(url: string, target: string): PreviousRun | null {
  const key = pageKey(url);
  const t = target.trim().toLowerCase();
  const hit = load().find((h) => pageKey(h.url) === key && (h.target || '').trim().toLowerCase() === t);
  return hit ? { score: hit.score, at: hit.at } : null;
}

/** "+6", "−3" or "±0". */
export const signed = (n: number): string => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '±0');

function load(): HistoryEntry[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
    return Array.isArray(list) ? (list as HistoryEntry[]) : [];
  } catch {
    return [];
  }
}

function store(list: HistoryEntry[]): void {
  try {
    if (list.length) localStorage.setItem(HISTORY_KEY, JSON.stringify(list));
    else localStorage.removeItem(HISTORY_KEY);
  } catch {
    // Storage can be full or disabled; history is a convenience
  }
}

let onPick: (params: URLSearchParams) => void = () => {};

/** Add an analysis to the top of the list, replacing an earlier run with the same parameters. */
export function saveHistory(entry: HistoryEntry): void {
  store([entry, ...load().filter((h) => h.params !== entry.params)].slice(0, MAX_HISTORY));
  renderHistory();
}

export function renderHistory(): void {
  const list = load();
  const details = byId<HTMLDetailsElement>('history-details');
  details.hidden = !list.length;
  byId('history-count').textContent = String(list.length);
  byId('history-list').replaceChildren(
    ...list.map((h) => {
      const btn = el('button', 'history-item');
      btn.type = 'button';
      const meta = [
        hostOf(h.url),
        h.target ? `target “${h.target}”` : '',
        h.competitors ? plural(h.competitors, 'competitor') : '',
        new Date(h.at).toLocaleDateString('en-GB')
      ];
      const score = el('span', `history-score ${scoreBand(h.score).band}`, String(h.score));
      if (h.previous) {
        const change = h.score - h.previous.score;
        const delta = el('span', `history-change ${change > 0 ? 'up' : change < 0 ? 'down' : ''}`, signed(change));
        delta.title = `${signed(change)} since the run before (${h.previous.score})`;
        score.appendChild(delta);
      }
      btn.append(score, el('span', 'history-title', h.title), el('span', 'history-meta', meta.filter(Boolean).join(', ')));
      btn.addEventListener('click', () => {
        details.open = false;
        onPick(new URLSearchParams(h.params));
      });
      const li = el('li');
      li.appendChild(btn);
      return li;
    })
  );
}

/** `pick` runs when an entry is chosen, with its link parameters. */
export function initHistory(pick: (params: URLSearchParams) => void, onCleared: () => void): void {
  onPick = pick;
  byId('btn-clear-history').addEventListener('click', () => {
    store([]);
    renderHistory();
    onCleared();
  });
  renderHistory();
}
