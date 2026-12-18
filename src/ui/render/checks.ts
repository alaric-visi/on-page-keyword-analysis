/** Content checks, on-page checks and target keyword placement. */
import { LONG_SENTENCE_WORDS, PLACEMENT_COLUMNS, type KeywordUse, type Results, type Scale } from '../../core';
import { clamp, fmt, plural } from '../../shared/format';
import { button, byId, el } from '../dom';
import { CONTENT_TARGETS, MATCH_SYMBOL, MATCH_TEXT, STATUS_ORDER, STATUS_TEXT } from '../labels';
import { fillTable } from '../table';
import { showSentence } from './extracted';
import { checkElementId, checkItem, setGroupScore, statusPill } from './score';

const PLACEMENT_IDS = new Set<string>(PLACEMENT_COLUMNS.map((c) => c.id));

/** A horizontal bar of good/warning/poor bands with a marker at the value. */
function rangeBar(scale: Scale, id: string, label: string, statusText: string): HTMLElement {
  const span = scale.max - scale.min;
  const bar = el('div', 'range');
  bar.setAttribute('role', 'img');
  const shown = scale.value > scale.max ? `${fmt(scale.max)}+` : fmt(scale.value);
  bar.setAttribute('aria-label', `${label}: ${shown}${scale.unit}. ${statusText}.`);
  for (const [from, to, band] of scale.bands) {
    const seg = el('span', `range-band ${band}`);
    seg.style.width = `${((to - from) / span) * 100}%`;
    bar.appendChild(seg);
  }
  const marker = el('span', 'range-marker');
  marker.style.left = `${clamp(((scale.value - scale.min) / span) * 100, 0, 100)}%`;
  bar.appendChild(marker);

  const pct = scale.unit.trim() === '%' ? '%' : '';
  const ends = el('div', 'range-scale');
  ends.setAttribute('aria-hidden', 'true');
  ends.append(el('span', '', `${scale.min}${pct}`), el('span', '', `${fmt(scale.max)}${pct}${id === 'depth' ? '+' : ''}`));
  const wrap = el('div', 'range-wrap');
  wrap.append(bar, ends);
  return wrap;
}

/** A check's value, with a trailing "(qualifier)" set smaller on its own line: "57" over "Fairly difficult". */
function metricValue(value: string): HTMLElement {
  const node = el('span', 'metric-value');
  const m = /^(.*\S)\s+\(([^()]+)\)$/.exec(value);
  if (!m) {
    node.textContent = value;
    return node;
  }
  node.append(m[1], el('span', 'metric-qualifier', m[2]));
  return node;
}

/** The longest sentences, each with its length and a link to it in the extracted text. */
function renderLongSentences(r: Results): void {
  const box = byId<HTMLDetailsElement>('long-sentences');
  const list = r.longSentences;
  box.hidden = !list.length;
  if (!list.length) return;
  const all = r.stats.longSentences;
  byId('long-sentences-summary').textContent = all > list.length
    ? `Longest sentences: ${list.length} of the ${fmt(all)} over ${LONG_SENTENCE_WORDS} words`
    : `${plural(all, 'sentence')} over ${LONG_SENTENCE_WORDS} words`;
  byId('long-sentences-list').replaceChildren(
    ...list.map((s) => {
      const li = el('li', 'long-item');
      const meta = el('div', 'long-meta');
      const show = button('link-button', 'Show in text', () => showSentence(s.text));
      show.setAttribute('aria-label', `Show this ${s.words}-word sentence in the extracted text`);
      meta.append(el('span', 'long-words', `${s.words} words`), show);
      li.append(el('p', 'long-text', s.text), meta);
      return li;
    })
  );
}

export function renderContent(r: Results): void {
  const group = r.score.groups.content;
  setGroupScore(byId('content-score'), group?.score);
  byId('health-grid').replaceChildren(
    ...(group?.checks ?? []).map((c) => {
      const box = el('div', 'health-metric-box');
      box.id = checkElementId('content', c.id);
      const header = el('div', 'metric-header');
      header.appendChild(el('h3', 'metric-label', c.label));
      if (CONTENT_TARGETS[c.id]) header.appendChild(el('span', 'metric-target', `Target: ${CONTENT_TARGETS[c.id]}`));
      const valueRow = el('div', 'metric-value-line');
      valueRow.append(metricValue(c.value), statusPill(c.status));
      box.append(header, valueRow);
      if (c.scale) box.appendChild(rangeBar(c.scale, c.id, c.label, STATUS_TEXT[c.status]));
      box.appendChild(el('p', 'metric-detail', c.detail));
      return box;
    })
  );
  renderLongSentences(r);
}

function serpNote(headAvailable: boolean, hasDescription: boolean): string {
  if (!headAvailable) return 'Title from the source; the meta description wasn’t available.';
  if (hasDescription) return 'Approximate: search engines may rewrite titles and snippets.';
  return 'No meta description, so search engines will choose a snippet from the page, perhaps like this.';
}

export function renderOnPage(r: Results): void {
  const card = byId('onpage-card');
  const group = r.score.groups.onPage;
  card.hidden = !r.onPage || !group;
  if (!r.onPage || !group) return;
  setGroupScore(byId('onpage-score'), group.score);
  const note = byId('onpage-note');
  note.textContent = 'The page’s <head> wasn’t available from this source, so title, meta description, robots, canonical and social tags can’t be checked.';
  note.hidden = r.onPage.headAvailable;

  const serp = r.onPage.serp;
  byId('serp-url').textContent = serp.displayUrl || 'Pasted HTML (no URL)';
  byId('serp-title').textContent = serp.title || '(no title tag)';
  const desc = byId('serp-desc');
  desc.classList.toggle('is-fallback', !serp.description);
  desc.textContent = serp.description || serp.fallbackSnippet || '';
  byId('serp-note').textContent = serpNote(serp.headAvailable, !!serp.description);

  const checks = group.checks.slice().sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status]);
  byId('onpage-checks').replaceChildren(...checks.map((c) => checkItem(c, 'onPage')));

  const outline = r.onPage.outline;
  byId('outline-details').hidden = !outline.length;
  byId('outline-summary').textContent = `Heading outline (${outline.length})`;
  byId('outline-list').replaceChildren(
    ...outline.map((h, i) => {
      const li = el('li', `outline-item outline-h${Math.min(h.level, 6)}`);
      const prev = outline[i - 1];
      const skipped = !!prev && h.level > prev.level + 1;
      li.append(el('span', 'outline-level', `H${h.level}`), el('span', 'outline-text', h.text));
      if (skipped) {
        li.classList.add('outline-skip');
        li.appendChild(el('span', 'visually-hidden', ' (skips a level)'));
      }
      return li;
    })
  );
}

/** "“x”: 5 uses (2 as variants)", or "“x”: not used". */
function useText(k: KeywordUse): string {
  if (!k.uses) return `“${k.term}”: not used`;
  return `“${k.term}”: ${plural(k.uses, 'use')}${k.variant ? ` (${k.variant} as variants)` : ''}`;
}

export function renderPlacement(r: Results): void {
  const card = byId('placement-card');
  const placement = r.placement;
  card.hidden = !placement;
  if (!placement) return;
  setGroupScore(byId('target-score'), r.score.groups.target?.score);
  const tracked = r.target ? (r.secondary.length ? 'target and secondary keywords' : 'target keyword') : r.secondary.length ? 'secondary keywords' : '';
  byId('placement-note').textContent = tracked
    ? `Where your ${tracked} and the most frequent terms appear on the page.${r.secondary.length ? ' Only the target keyword is scored.' : ''}`
    : 'Where the most frequent terms appear on the page. Add a target keyword in the options to check it too.';

  const summary = byId('target-summary');
  const extra = byId('target-checks');
  summary.replaceChildren();
  extra.replaceChildren();
  if (r.target) {
    const t = r.target;
    const parts = [`“${t.term}” is used ${plural(t.uses, 'time')} in the content`];
    if (t.variant) parts.push(`${t.exact} exact, ${t.variant} as variants (${t.variants.slice(0, 3).join(', ')})`);
    parts.push(`${t.density.toFixed(1)}% of all words`);
    summary.appendChild(el('p', 'target-line', `${parts.join(', ')}.`));
    // Placement checks are in the table; list the others
    extra.append(...t.checks.filter((c) => !PLACEMENT_IDS.has(c.id) && c.status !== 'na').map((c) => checkItem(c, 'target', false)));
  }
  if (r.secondary.length) summary.appendChild(el('p', 'target-line is-secondary', `Secondary: ${r.secondary.map(useText).join('; ')}.`));
  extra.hidden = !extra.children.length;

  fillTable(byId<HTMLTableElement>('placement-table'), {
    caption: 'Where each term appears on the page',
    rows: placement.rows,
    rowClass: (row) => (row.kind === 'keyword' ? '' : `is-${row.kind}`),
    columns: [
      {
        label: 'Term',
        headClass: 'placement-term-col',
        cell: (row) => ({
          content: row.kind === 'keyword' ? row.term : [row.term, el('span', `target-flag${row.kind === 'secondary' ? ' is-secondary' : ''}`, row.kind)],
          className: 'placement-term'
        })
      },
      ...placement.columns.map((c) => ({
        label: c.label,
        cell: (row: (typeof placement.rows)[number]) => {
          const v = row.cells[c.id];
          const mark = el('span', 'match-mark', MATCH_SYMBOL[v]);
          mark.setAttribute('aria-hidden', 'true');
          return { content: [mark, el('span', 'visually-hidden', MATCH_TEXT[v])], className: `match match-${v}`, title: `${c.label}: ${MATCH_TEXT[v]}` };
        }
      }))
    ]
  });
}
