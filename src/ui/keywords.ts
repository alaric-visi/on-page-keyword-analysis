/** Keywords card: term sets, the table/cloud/graph views, and the keyword-in-context panel. */
import { concordance, type Entity, type Term, type TermSet } from '../core';
import { fmt, hostOf, plural } from '../shared/format';
import { byId, el, appendMarked, pressSegment, button, downloadFile } from './dom';
import { showToast } from './status';
import { showIntent, form } from './form';
import { GraphView } from './graph/GraphView';
import { topicCssColour } from './graph/palette';
import { SET_NOTES } from './labels';
import { markSelectedRow, renderCloud, renderTermTable, termMatches, viewRows } from './render/terms';
import { termsViewCsv } from './export/csv';
import { setTextHighlight } from './render/extracted';
import { state, termsFor, type TermView } from './state';

const CONTEXT_PREVIEW = 8;
const CONTEXT_ALL = 200;
const LINKED_TERMS = 8;
const SET_LABELS: Record<TermSet, string> = { frequency: 'Keywords', phrase: 'Phrases', related: 'Related terms', entities: 'Entities' };

let graph: GraphView | null = null;
const table = () => byId<HTMLTableElement>('terms-table');
const keywordButtons = (attr: 'set' | 'view') => [...document.querySelectorAll<HTMLElement>(`#keywords-card [data-${attr}]`)];

/** "12 of 40 terms" while filtering. */
function renderFilterCount(terms: Term[]): void {
  const shown = state.termFilter.trim() ? terms.filter((t) => termMatches(t, state.termFilter)).length : null;
  byId('terms-filter-count').textContent = shown === null ? '' : `${fmt(shown)} of ${plural(terms.length, 'term')}`;
}

function renderTable(terms: Term[]): void {
  const r = state.results;
  if (!r) return;
  renderFilterCount(terms);
  renderTermTable(table(), terms, {
    set: state.activeSet,
    filter: state.termFilter,
    graph: r.graphs[state.activeSet],
    sort: state.sort[state.activeSet],
    selectedKey: state.context?.set === state.activeSet ? state.context.key : null,
    showIntent: showIntent(),
    onPick: (t) => openContext(t),
    onSort: (key, defaultDir) => {
      const sort = state.sort[state.activeSet];
      if (sort.key === key) sort.dir = sort.dir === 'asc' ? 'desc' : 'asc';
      else Object.assign(sort, { key, dir: defaultDir });
      renderTable(terms);
      table().querySelector<HTMLElement>('th[aria-sort] .sort-btn')?.focus();
    }
  });
}

export function renderTerms(): void {
  const r = state.results;
  if (!r) return;
  byId('count-frequency').textContent = String(r.highFrequencyKeywords.length);
  byId('count-phrases').textContent = String(r.keyPhrases.length);
  byId('count-related').textContent = String(r.relatedTerms.length);
  byId('count-entities').textContent = String(r.entities.length);
  byId('term-set-note').textContent = state.activeSet === 'frequency' && r.options.minPhraseWords > 1
    ? `Phrases of ${r.options.minPhraseWords}+ words (set by “Min phrase words”). Select one to see it in context.`
    : SET_NOTES[state.activeSet];

  const terms = termsFor(state.activeSet);
  const termGraph = r.graphs[state.activeSet];
  if (state.activeView === 'table') renderTable(terms);
  else if (state.activeView === 'cloud') renderCloud(byId('term-cloud'), terms, termGraph, (t) => openContext(t));
  graph?.setData(terms, termGraph, state.activeSet, showIntent());
  graph?.setSelected(state.context?.set === state.activeSet ? state.context.key : null);
}

/** The terms a term shares most sentences with, strongest first, as links to their own context. */
function renderLinkedTerms(term: Term): void {
  const r = state.results;
  const terms = termsFor(state.activeSet);
  const index = terms.findIndex((t) => t.key === term.key);
  const g = r?.graphs[state.activeSet];
  const links = g && index >= 0 && index < g.nodes
    ? g.edges.filter((e) => e.a === index || e.b === index).sort((x, y) => y.strength - x.strength).slice(0, LINKED_TERMS)
    : [];
  byId('context-links').hidden = !links.length;
  byId('context-links-list').replaceChildren(
    ...links.map((e) => {
      const other = e.a === index ? e.b : e.a;
      const t = terms[other];
      const btn = button('linked-term', t.word, () => openContext(t));
      btn.style.setProperty('--topic', topicCssColour(g?.clusters[other] ?? -1));
      btn.title = `${plural(e.shared, 'shared sentence')}; association ${e.strength.toFixed(2)}`;
      btn.setAttribute('aria-label', `${t.word}: ${plural(e.shared, 'shared sentence')}. Show in context`);
      const meter = el('span', 'linked-strength');
      meter.style.setProperty('--strength', String(e.strength));
      meter.setAttribute('aria-hidden', 'true');
      btn.appendChild(meter);
      const li = el('li');
      li.appendChild(btn);
      return li;
    })
  );
}

/** Show the sentences that use a term. */
export function openContext(term: Term, all = false): void {
  const { source, results } = state;
  if (!source || !results) return;
  state.context = { set: state.activeSet, key: term.key, all };
  const result = concordance(source, term.word, {
    stem: state.activeSet !== 'entities' && results.options.stemWords,
    also: (term as Partial<Entity>).also,
    limit: all ? CONTEXT_ALL : CONTEXT_PREVIEW
  });
  byId('context-panel').hidden = false;
  byId('context-title').replaceChildren(
    `“${term.word}” in context`,
    el('span', 'context-count', `${plural(result.total, 'use')} in ${plural(result.sentences, 'sentence')}`)
  );
  const items = result.items.map((item) => {
    const li = el('li');
    appendMarked(li, item);
    return li;
  });
  byId('context-list').replaceChildren(...(items.length ? items : [el('li', 'panel-empty', 'No matching sentences found.')]));
  const more = byId('btn-more-context');
  more.hidden = all || result.sentences <= result.items.length;
  more.textContent = `Show all ${plural(result.sentences, 'sentence')}`;
  renderLinkedTerms(term);
  markSelectedRow(table(), term.key);
  graph?.setSelected(term.key);
  setTextHighlight({ term: term.word, stem: state.activeSet !== 'entities' && results.options.stemWords, also: (term as Partial<Entity>).also });
}

export function closeContext(): void {
  state.context = null;
  byId('context-panel').hidden = true;
  markSelectedRow(table(), null);
  graph?.setSelected(null);
  setTextHighlight(null);
}

/** After re-analysis, keep the context panel open if its term still exists. */
export function refreshContext(): void {
  const ctx = state.context;
  if (!ctx) return;
  const term = ctx.set === state.activeSet ? termsFor(ctx.set).find((t) => t.key === ctx.key) : undefined;
  if (term) openContext(term, ctx.all);
  else closeContext();
}

/** Pause the graph's animation while the results are hidden, and resume it after. */
export function setGraphPaused(paused: boolean): void {
  if (paused) graph?.pause();
  else graph?.resume();
}

/** Clear the table filter, e.g. for a new page. */
export function clearTermFilter(): void {
  state.termFilter = '';
  byId<HTMLInputElement>('terms-filter').value = '';
}

/** Download the table as shown: this term set, filtered and sorted. */
function exportView(): void {
  const terms = termsFor(state.activeSet);
  const rows = viewRows(terms, state.activeSet, state.sort[state.activeSet], state.termFilter).map(({ t }) => t);
  if (!rows.length) {
    showToast('No rows to download', 'error');
    return;
  }
  const url = state.source?.url;
  const where = url ? hostOf(url).replace(/[^a-z0-9.-]+/gi, '-') : 'text';
  downloadFile(`keywords-${where}-${state.activeSet}.csv`, termsViewCsv(state.activeSet, rows), 'text/csv;charset=utf-8');
  showToast(`Downloaded ${plural(rows.length, 'row')}`, 'success');
}

/** Printing shows the table whichever view is on screen. */
export function prepareTableForPrint(): void {
  if (state.activeView !== 'table') renderTable(termsFor(state.activeSet));
}

/** Printing shows a picture of the graph and its topics, term by term. */
export function prepareGraphForPrint(): void {
  const r = state.results;
  const block = byId('print-graph');
  const g = r?.graphs[state.activeSet];
  if (!r || !g || !g.nodes) {
    block.hidden = true;
    return;
  }
  block.hidden = false;
  const terms = termsFor(state.activeSet);
  byId('print-graph-title').textContent = `Topics in the ${SET_LABELS[state.activeSet].toLowerCase()} graph`;
  const image = byId<HTMLImageElement>('print-graph-image');
  const src = graph?.snapshot();
  image.hidden = !src;
  if (src) image.src = src;
  const topics = g.topics.map((t, i) => {
    const li = el('li', 'print-topic');
    const swatch = el('span', 'cluster-dot');
    swatch.style.setProperty('--topic', topicCssColour(i));
    li.append(swatch, el('strong', '', t.name), `: ${t.members.map((m) => terms[m]?.word).filter(Boolean).join(', ')}`);
    return li;
  });
  if (!topics.length) topics.push(el('li', 'print-topic', 'No topics: too few terms share sentences.'));
  byId('print-topics').replaceChildren(...topics);
}

function selectSet(set: TermSet): void {
  state.activeSet = set;
  pressSegment(keywordButtons('set'), 'set', set);
  closeContext();
  renderTerms();
}

function selectView(view: TermView): void {
  state.activeView = view;
  pressSegment(keywordButtons('view'), 'view', view);
  byId('view-table').hidden = view !== 'table';
  byId('view-cloud').hidden = view !== 'cloud';
  byId('view-graph').hidden = view !== 'graph';
  if (view === 'graph') graph?.show();
  else graph?.hide();
  renderTerms();
}

export function initKeywords(): void {
  graph = new GraphView(byId('view-graph'), {
    onSelect: (index) => {
      const term = termsFor(state.activeSet)[index];
      if (term) openContext(term);
    },
    fileName: () => {
      const url = state.source?.url;
      const where = url ? hostOf(url).replace(/[^a-z0-9.-]+/gi, '-') : 'text';
      return `keyword-graph-${where}-${state.activeSet}`;
    },
    caption: () => {
      const s = state.source;
      const page = s?.url ? hostOf(s.url) : s?.label ?? '';
      return [page, SET_LABELS[state.activeSet]].filter(Boolean).join(' · ');
    }
  });
  for (const btn of keywordButtons('set')) btn.addEventListener('click', () => selectSet(btn.dataset.set as TermSet));
  for (const btn of keywordButtons('view')) btn.addEventListener('click', () => selectView(btn.dataset.view as TermView));
  byId('btn-close-context').addEventListener('click', closeContext);
  byId('btn-more-context').addEventListener('click', () => {
    const ctx = state.context;
    const term = ctx && termsFor(ctx.set).find((t) => t.key === ctx.key);
    if (term) openContext(term, true);
  });
  // Intent tags are display-only, so there's nothing to re-analyse
  form.intent().addEventListener('change', renderTerms);
  const filter = byId<HTMLInputElement>('terms-filter');
  filter.addEventListener('input', () => {
    state.termFilter = filter.value;
    if (state.results) renderTable(termsFor(state.activeSet));
  });
  byId('btn-export-view').addEventListener('click', exportView);
}
