/** The source and options form: reading it, filling it from a link, and the input mode tabs. */
import { GRAPH_NODES, normaliseOptions, validateUrl, type Options } from '../core';
import { plural } from '../shared/format';
import { byId, el } from './dom';
import { state, type InputMode } from './state';

const MAX_COMPETITORS = 4;

export const form = {
  url: () => byId<HTMLInputElement>('input-url'),
  text: () => byId<HTMLTextAreaElement>('input-text'),
  competitors: () => byId<HTMLTextAreaElement>('input-competitors'),
  stopwords: () => byId<HTMLInputElement>('check-stopwords'),
  stem: () => byId<HTMLInputElement>('check-stem'),
  intent: () => byId<HTMLInputElement>('check-intent'),
  maxKeywords: () => byId<HTMLInputElement>('input-max-keywords'),
  minPhrase: () => byId<HTMLInputElement>('input-min-phrase'),
  target: () => byId<HTMLInputElement>('input-target'),
  secondary: () => byId<HTMLInputElement>('input-secondary'),
  graphNodes: () => byId<HTMLSelectElement>('graph-nodes')
};

/** The analysis options, with the number boxes corrected to the values actually used. */
export function readOptions(): Options {
  const opts = normaliseOptions({
    removeStopwords: form.stopwords().checked,
    stemWords: form.stem().checked,
    maxKeywords: form.maxKeywords().value,
    minWordLength: 2,
    minPhraseWords: form.minPhrase().value,
    graphNodes: form.graphNodes().value,
    target: form.target().value,
    secondary: form.secondary().value
  });
  form.maxKeywords().value = String(opts.maxKeywords);
  form.minPhrase().value = String(opts.minPhraseWords);
  return opts;
}

export const showIntent = (): boolean => form.intent().checked;

/** Choose how many terms the graph shows: one of the list's steps, nearest the value. */
export function setGraphNodes(n: number): void {
  const select = form.graphNodes();
  const values = [...select.options].map((o) => Number(o.value));
  const nearest = values.reduce((best, v) => (Math.abs(v - n) < Math.abs(best - n) ? v : best), values[0]);
  select.value = String(nearest);
}

/** The graph draws from the listed terms, so asking it for more terms lists more too. */
export function listEnoughForGraph(): void {
  const wanted = Number(form.graphNodes().value);
  if (wanted > Number(form.maxKeywords().value)) form.maxKeywords().value = String(wanted);
}

export function selectMode(mode: InputMode, focus = false): void {
  state.mode = mode;
  for (const tab of document.querySelectorAll<HTMLElement>('.mode-tab')) {
    const on = tab.dataset.mode === mode;
    tab.classList.toggle('active', on);
    tab.setAttribute('aria-selected', String(on));
    tab.tabIndex = on ? 0 : -1;
    if (on && focus) tab.focus();
  }
  byId('url-wrapper').hidden = mode !== 'url';
  byId('text-wrapper').hidden = mode === 'url';
  byId('btn-analyze-label').textContent = mode === 'url' ? 'Analyse page' : 'Analyse text';
}

export function updateTextCount(): void {
  const n = (form.text().value.match(/[\p{L}\p{N}]+/gu) || []).length;
  byId('text-count').textContent = plural(n, 'word');
}

export interface CompetitorList {
  /** Valid, distinct, not the main page, at most four. */
  urls: string[];
  /** Entries that can't be used. */
  problems: string[];
  /** Entries left out on purpose, such as repeats. */
  notes: string[];
}

/** Competitor URLs from the textarea, and what was wrong with the rest. */
export function readCompetitorUrls(mainUrl: string): CompetitorList {
  const urls: string[] = [];
  const problems: string[] = [];
  const notes: string[] = [];
  const seen = new Set<string>();
  for (const raw of form.competitors().value.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean)) {
    const check = validateUrl(raw);
    if (!check.valid) problems.push(`${raw}: ${check.error}`);
    else if (check.url === mainUrl) notes.push(`${raw} is the page you’re analysing, so it’s left out.`);
    else if (seen.has(check.url)) notes.push(`${raw} is listed twice.`);
    else {
      seen.add(check.url);
      urls.push(check.url);
    }
  }
  if (urls.length > MAX_COMPETITORS) problems.push(`Only the first ${MAX_COMPETITORS} of ${urls.length} competitor URLs are compared.`);
  return { urls: urls.slice(0, MAX_COMPETITORS), problems, notes };
}

// --- Inline feedback on the URL fields ------------------------------------------------

function showFeedback(field: HTMLInputElement | HTMLTextAreaElement, box: HTMLElement, problems: string[], notes: string[] = []): void {
  field.setAttribute('aria-invalid', String(problems.length > 0));
  box.replaceChildren(...problems.map((p) => el('p', 'field-problem', p)), ...notes.map((n) => el('p', 'field-ok', n)));
}

/** Mark the page URL if it can't be analysed; returns whether it can (an empty box counts as fine here). */
export function checkPageUrl(): boolean {
  const value = form.url().value.trim();
  const check = value ? validateUrl(value) : null;
  showFeedback(form.url(), byId('url-feedback'), check && !check.valid ? [check.error] : []);
  return !check || check.valid;
}

/** Say which competitor URLs will be compared and why any are left out. */
export function checkCompetitorUrls(): void {
  const main = validateUrl(form.url().value.trim());
  const { urls, problems, notes } = readCompetitorUrls(main.valid ? main.url : '');
  const summary = urls.length ? [`${plural(urls.length, 'page')} to compare.`] : [];
  showFeedback(form.competitors(), byId('compare-feedback'), problems, [...summary, ...notes]);
}

/** Check the URL fields as they're edited: after a pause in typing, and on leaving a field. */
export function initUrlChecks(): void {
  const url = form.url();
  // The page URL is checked on leaving it, then live while it's marked wrong
  url.addEventListener('blur', checkPageUrl);
  url.addEventListener('input', () => {
    if (url.getAttribute('aria-invalid') === 'true') checkPageUrl();
    if (form.competitors().value.trim()) checkCompetitorUrls();
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const competitors = form.competitors();
  competitors.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(checkCompetitorUrls, 400);
  });
  competitors.addEventListener('blur', () => {
    clearTimeout(timer);
    checkCompetitorUrls();
  });
}

/** Link parameters that re-run the current analysis. Competitors are the ones last analysed. */
export function toParams(): URLSearchParams {
  const o = readOptions();
  const p = new URLSearchParams();
  p.set('url', form.url().value.trim());
  if (o.target) p.set('target', o.target);
  if (o.secondary.length) p.set('also', o.secondary.join(', '));
  for (const c of state.competitors) p.append('vs', c.url);
  if (o.stemWords) p.set('stem', '1');
  if (!o.removeStopwords) p.set('stop', '0');
  if (o.maxKeywords !== 20) p.set('max', String(o.maxKeywords));
  if (o.minPhraseWords !== 1) p.set('minphrase', String(o.minPhraseWords));
  if (o.graphNodes !== GRAPH_NODES.default) p.set('nodes', String(o.graphNodes));
  return p;
}

/** Fill the form from link parameters. Returns false when there's no URL to analyse. */
export function applyParams(p: URLSearchParams): boolean {
  const url = p.get('url');
  if (!url) return false;
  selectMode('url');
  form.url().value = url;
  form.target().value = p.get('target') || '';
  form.secondary().value = p.get('also') || '';
  const vs = p.getAll('vs');
  form.competitors().value = vs.join('\n');
  byId<HTMLDetailsElement>('compare-details').open = vs.length > 0;
  form.stem().checked = p.get('stem') === '1';
  form.stopwords().checked = p.get('stop') !== '0';
  form.maxKeywords().value = p.get('max') || '20';
  form.minPhrase().value = p.get('minphrase') || '1';
  setGraphNodes(Number(p.get('nodes')) || GRAPH_NODES.default);
  checkPageUrl();
  checkCompetitorUrls();
  return true;
}

/** A shareable link to the current analysis. */
export function shareUrl(): string {
  const u = new URL(location.href);
  u.search = toParams().toString();
  u.hash = '';
  return u.href;
}

/** Keep the address bar in step with the analysis on screen, so reloading re-runs it. */
export function updateAddressBar(): void {
  if (state.source?.kind !== 'url') return;
  history.replaceState(null, '', `?${toParams().toString()}`);
}
