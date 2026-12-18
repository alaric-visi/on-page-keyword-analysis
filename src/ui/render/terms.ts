/** The keyword views: a sortable table and a cloud. */
import type { Entity, Spread, Term, TermGraph, TermSet } from '../../core';
import { capitalise, fmt, plural } from '../../shared/format';
import { button, el, svgEl } from '../dom';
import { topicCssColour } from '../graph/palette';
import { INTENT_LABELS, PLACE_LABELS, SET_NOTES } from '../labels';
import type { SortState } from '../state';
import { fillTable, type Column } from '../table';

interface TermColumn {
  key: string;
  label: string;
  num?: boolean;
  title?: string;
  /** Sort value; text columns sort A–Z first, numbers largest first. */
  sort?: (t: Term) => number | string;
  render: (t: Term) => string | Node;
}

const NO_SPREAD: Spread = { bins: [], first: 100, coverage: 0 };

/** Where in the text a term is used: a small bar chart across the text. */
function spreadSvg(spread: Spread = NO_SPREAD): SVGSVGElement {
  const svg = svgEl('svg', { class: 'spread', viewBox: '0 0 120 20', role: 'img' });
  svg.setAttribute('aria-label', `First used ${spread.first}% into the text; appears in ${spread.coverage} of 10 sections`);
  svg.appendChild(svgEl('rect', { class: 'spread-base', x: 0, y: 18, width: 120, height: 2 }));
  const max = Math.max(1, ...spread.bins);
  const w = 120 / Math.max(1, spread.bins.length);
  spread.bins.forEach((count, i) => {
    if (!count) return;
    const h = Math.max(3, Math.round((Math.sqrt(count) / Math.sqrt(max)) * 18));
    svg.appendChild(svgEl('rect', { class: 'spread-bar', x: i * w, y: 20 - h, width: Math.max(1.5, w - 0.6), height: h }));
  });
  return svg;
}

function placeChips(t: Term): HTMLElement {
  const places = t.places || [];
  if (!places.length) {
    const dash = el('span', 'muted-dash', '—');
    dash.title = 'Not in the title, headings, intro, meta description, URL or alt text';
    return dash;
  }
  const wrap = el('span', 'place-chips');
  for (const p of places) wrap.appendChild(el('span', `place-chip${p === 'title' || p === 'h1' ? ' strong' : ''}`, PLACE_LABELS[p]));
  return wrap;
}

function tableColumns(set: TermSet): TermColumn[] {
  const term: TermColumn = { key: 'term', label: set === 'phrase' ? 'Phrase' : set === 'entities' ? 'Name' : 'Term', sort: (t) => t.word, render: (t) => t.word };
  const spread: TermColumn = { key: 'first', label: 'Where in the text', sort: (t) => t.spread?.first ?? 100, render: (t) => spreadSvg(t.spread), title: 'Sort by first use' };
  const count = (key: 'freq' | 'total', label: string): TermColumn => ({ key, label, num: true, sort: (t) => t[key] ?? 0, render: (t) => fmt(t[key] ?? 0) });
  if (set === 'entities') {
    const type = (t: Term) => (t as Entity).type;
    return [
      term,
      { key: 'type', label: 'Type (guess)', sort: type, render: (t) => el('span', `entity-type type-${type(t).toLowerCase()}`, type(t)) },
      count('freq', 'Mentions'),
      spread
    ];
  }
  if (set === 'related') {
    return [
      term,
      count('freq', 'Near keywords'),
      count('total', 'Total uses'),
      { key: 'lift', label: 'Association', num: true, sort: (t) => t.lift ?? 0, render: (t) => `${t.lift}×` },
      spread
    ];
  }
  const cols: TermColumn[] = [
    term,
    count('freq', 'Count'),
    { key: 'density', label: 'Density', num: true, sort: (t) => t.density ?? 0, render: (t) => `${(t.density ?? 0).toFixed(2)}%` }
  ];
  if (set === 'frequency') {
    cols.push({ key: 'tfidf', label: 'TF-IDF', num: true, sort: (t) => t.tfidf ?? -1, render: (t) => (typeof t.tfidf === 'number' ? t.tfidf.toFixed(4) : '—') });
  }
  cols.push({ key: 'places', label: 'Appears in', render: placeChips }, spread);
  return cols;
}

/** Whether a term matches filter text: its word, other forms or other names. */
export function termMatches(t: Term, filter: string): boolean {
  const q = filter.trim().toLowerCase();
  if (!q) return true;
  return [t.word, ...(t.forms ?? []), ...((t as Partial<Entity>).also ?? [])].some((s) => s.toLowerCase().includes(q));
}

/** The order rows are shown in: the engine's ranking, or by the chosen column. */
function sortedRows(terms: Term[], cols: TermColumn[], sort: SortState): { t: Term; i: number }[] {
  const rows = terms.map((t, i) => ({ t, i }));
  if (sort.key === 'rank') return rows;
  const by = (cols.find((c) => c.key === sort.key) || cols[1]).sort;
  if (!by) return rows;
  const dir = sort.dir === 'asc' ? 1 : -1;
  return rows.sort((a, b) => {
    const va = by(a.t);
    const vb = by(b.t);
    const cmp = typeof va === 'string' && typeof vb === 'string' ? va.localeCompare(vb) : Number(va) - Number(vb);
    return cmp * dir || a.i - b.i;
  });
}

/** The rows of a term set as the table shows them: filtered, then sorted. `i` is each term's index in the set. */
export function viewRows(terms: Term[], set: TermSet, sort: SortState, filter: string): { t: Term; i: number }[] {
  return sortedRows(terms, tableColumns(set), sort).filter(({ t }) => termMatches(t, filter));
}

export interface TermTableOptions {
  set: TermSet;
  /** Show only terms containing this text. */
  filter: string;
  graph: TermGraph;
  sort: SortState;
  selectedKey: string | null;
  showIntent: boolean;
  onPick: (t: Term) => void;
  /** A column header was chosen; the caller re-sorts and re-renders. */
  onSort: (key: string, defaultDir: SortState['dir']) => void;
}

const EMPTY_TABLE: Record<TermSet, string> = {
  frequency: 'No terms extracted.',
  phrase: 'No phrase appears more than once.',
  related: 'No terms stand out as related; the text may be too short or too uniform.',
  entities: 'No terms extracted.'
};

function termHeader(t: Term, index: number, o: TermTableOptions): Node[] {
  const out: Node[] = [];
  if (index < o.graph.nodes) {
    const c = o.graph.clusters[index] ?? -1;
    const dot = el('span', `cluster-dot${c < 0 ? ' hollow' : ''}`);
    dot.style.setProperty('--topic', topicCssColour(c));
    dot.setAttribute('aria-hidden', 'true');
    dot.title = c >= 0 ? `Topic: ${o.graph.topics[c]?.name}` : 'In the graph, not in a topic';
    out.push(dot);
  }
  const btn = button('term-btn', t.word, () => o.onPick(t));
  btn.setAttribute('aria-label', `${t.word}: show in context`);
  out.push(btn);
  if (t.forms && t.forms.length > 1) {
    const forms = el('span', 'term-forms', `+${t.forms.length - 1} form${t.forms.length > 2 ? 's' : ''}`);
    forms.title = `Also: ${t.forms.slice(1).join(', ')}`;
    out.push(forms);
  }
  if (o.showIntent && t.intent) {
    const label = INTENT_LABELS[t.intent];
    const badge = el('span', `intent-badge intent-${label.toLowerCase()}`, label);
    badge.title = `${capitalise(t.intent)} signal: ${(t.intentSignals || []).join(', ')}`;
    badge.style.marginLeft = '8px';
    out.push(badge);
  }
  return out;
}

export function renderTermTable(table: HTMLTableElement, terms: Term[], o: TermTableOptions): void {
  if (!terms.length) {
    table.replaceChildren(el('caption', 'panel-empty', EMPTY_TABLE[o.set]));
    return;
  }
  const rows = viewRows(terms, o.set, o.sort, o.filter);
  if (!rows.length) {
    table.replaceChildren(el('caption', 'panel-empty', `No terms match “${o.filter.trim()}”.`));
    return;
  }
  const cols = tableColumns(o.set);
  const columns: Column<{ t: Term; i: number }>[] = cols.map((c, ci) => ({
    label: c.label,
    className: c.num ? 'num' : '',
    ariaSort: o.sort.key === c.key ? (o.sort.dir === 'asc' ? 'ascending' : 'descending') : undefined,
    head: () => {
      if (!c.sort) return el('span', 'th-plain', c.label);
      const btn = button('sort-btn', c.label, () => o.onSort(c.key, typeof c.sort?.(terms[0]) === 'string' || c.key === 'first' ? 'asc' : 'desc'));
      if (c.title) btn.title = c.title;
      return btn;
    },
    cell: ci === 0 ? ({ t, i }) => ({ content: termHeader(t, i, o), className: '' }) : ({ t }) => c.render(t)
  }));
  fillTable(table, {
    caption: `${SET_NOTES[o.set]} Column headers sort the table.`,
    columns,
    rows,
    rowKey: ({ t }) => t.key,
    rowClass: ({ t }) => (t.key === o.selectedKey ? 'is-selected' : '')
  });
}

/** Highlight the row of the term shown in context. */
export function markSelectedRow(table: HTMLTableElement, key: string | null): void {
  for (const tr of table.querySelectorAll<HTMLTableRowElement>('tbody tr')) tr.classList.toggle('is-selected', !!key && tr.dataset.key === key);
}

/** Terms in alphabetical order, sized by count: easier to scan than a ranked list. */
export function renderCloud(list: HTMLElement, terms: Term[], graph: TermGraph, onPick: (t: Term) => void): void {
  if (!terms.length) {
    list.replaceChildren(el('li', 'panel-empty', 'No terms to show.'));
    return;
  }
  const roots = terms.map((t) => Math.sqrt(t.freq));
  const max = Math.max(...roots);
  const min = Math.min(...roots);
  const items = terms
    .map((t, i) => ({ t, i }))
    .sort((a, b) => a.t.word.localeCompare(b.t.word))
    .map(({ t, i }) => {
      const share = max === min ? 0.5 : (Math.sqrt(t.freq) - min) / (max - min);
      const topic = i < graph.nodes ? graph.clusters[i] ?? -1 : -1;
      const btn = button(`cloud-term${topic >= 0 ? ' in-topic' : ''}`, t.word, () => onPick(t));
      btn.style.fontSize = `${Math.round(13 + share * 17)}px`;
      btn.style.fontWeight = share > 0.6 ? '700' : share > 0.3 ? '600' : '500';
      if (topic >= 0) {
        btn.style.setProperty('--topic', topicCssColour(topic));
        btn.title = `Topic: ${graph.topics[topic]?.name}`;
      }
      btn.setAttribute('aria-label', `${t.word}, ${plural(t.freq, 'use')}: show in context`);
      const li = el('li');
      li.appendChild(btn);
      return li;
    });
  list.replaceChildren(...items);
}
