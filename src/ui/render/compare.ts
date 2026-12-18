/** Competitor comparison card: the pages side by side, topic gaps with examples, and names and topics unique to each side. */
import { concordance, type ComparedPage, type Comparison, type Gap } from '../../core';
import { capitalise, fmt, hostOf, plural } from '../../shared/format';
import { appendMarked, button, byId, el, externalLink } from '../dom';
import { fetchedCompetitors, state, type Competitor } from '../state';
import { fillTable, plainHead } from '../table';
import { copyText } from '../status';
import { statusPill } from './score';

/** A row of the pages table: a compared page, or a competitor that couldn't be fetched. */
type PageRow = { page: ComparedPage; mine: boolean } | { failed: Competitor & { error: string } };

function pagesTable(cmp: Comparison | null): void {
  const rows: PageRow[] = [];
  if (cmp) rows.push({ page: cmp.pages[0], mine: true });
  // Competitors in the order they were entered, including any that couldn't be fetched
  let fetched = 0;
  for (const c of state.competitors) {
    if (c.error === undefined) {
      fetched += 1;
      if (cmp) rows.push({ page: cmp.pages[fetched], mine: false });
    } else {
      rows.push({ failed: c });
    }
  }
  const num = (value: (p: ComparedPage) => string) => (row: PageRow) => ('page' in row ? value(row.page) : null);
  fillTable(byId<HTMLTableElement>('compare-pages'), {
    caption: 'Your page compared with competitor pages',
    rows,
    rowClass: (row) => ('failed' in row ? 'compare-failed' : row.mine ? 'is-target' : ''),
    columns: [
      {
        label: 'Page',
        cell: (row) => {
          if ('failed' in row) return { content: [el('span', 'compare-label', row.failed.label), el('span', 'compare-host', hostOf(row.failed.url))], className: 'compare-page' };
          const label = el('span', 'compare-label', row.page.label);
          if (row.mine) return { content: label, className: 'compare-page' };
          const link = externalLink('compare-host', row.page.url, hostOf(row.page.url));
          link.title = row.page.title || row.page.url;
          return { content: [label, link], className: 'compare-page' };
        }
      },
      {
        label: 'Words',
        className: 'num',
        cell: (row) => ('page' in row ? fmt(row.page.words) : { content: `Couldn’t fetch: ${row.failed.error}`, className: '', colSpan: 5 })
      },
      { label: 'Score', className: 'num', cell: num((p) => String(p.score)) },
      { label: 'Readability', className: 'num', cell: num((p) => String(p.readability)) },
      { label: 'Intent', cell: num((p) => capitalise(p.intent)) },
      { label: 'Distinctive terms', cell: (row) => ('page' in row ? { content: row.page.distinctive.join(', ') || '—', className: 'compare-distinctive' } : null) }
    ]
  });
}

/** One bar of a rate pair, with its number beside it. */
function rateRow(side: 'theirs' | 'yours', rate: number, max: number): HTMLElement {
  const row = el('span', `rate-row is-${side}`);
  const track = el('span', 'rate-track');
  const bar = el('span', 'rate-bar');
  bar.style.setProperty('--share', String(max ? rate / max : 0));
  track.appendChild(bar);
  row.append(track, el('span', 'rate-num', String(rate)));
  return row;
}

/** Competitors' rate over yours as two thin bars on the table's shared scale. */
function ratePair(g: Gap, max: number): HTMLElement {
  const yours = g.yours ? g.yourRate : 0;
  const pair = el('span', 'rate-pair');
  pair.setAttribute('role', 'img');
  pair.setAttribute('aria-label', `Competitors ${g.theirRate}, your page ${yours} uses per 1,000 words`);
  pair.append(rateRow('theirs', g.theirRate, max), rateRow('yours', yours, max));
  return pair;
}

function rateLegend(): HTMLElement {
  const legend = el('p', 'rate-legend');
  legend.setAttribute('aria-hidden', 'true');
  legend.append(el('span', 'is-theirs', 'Competitors (median)'), el('span', 'is-yours', 'Your page'));
  return legend;
}

function gapsTable(cmp: Comparison): HTMLElement[] {
  const ok = fetchedCompetitors();
  const maxRate = Math.max(...cmp.gaps.map((g) => g.theirRate));
  const table = el('table', 'data-table terms-table compare-gap-table');
  fillTable(table, {
    caption: 'Topics competitors cover that your page lacks',
    rows: cmp.gaps,
    columns: [
      {
        label: 'Term',
        head: plainHead('Term'),
        cell: (g) => {
          const btn = button('term-btn', g.term, () => openCompetitorContext(g));
          btn.setAttribute('aria-label', `${g.term}: see how competitors use it`);
          return btn;
        }
      },
      {
        label: 'Used by',
        head: plainHead('Used by'),
        cell: (g) => {
          const chips = el('span', 'place-chips');
          for (const ci of g.competitors) chips.appendChild(el('span', 'place-chip', ok[ci].label.replace('Competitor ', 'C')));
          return { content: chips, title: g.competitors.map((ci) => `${ok[ci].label}: ${hostOf(ok[ci].url)}`).join('\n') };
        }
      },
      {
        label: 'Uses per 1,000 words',
        title: 'Competitors’ median rate compared with yours',
        head: plainHead('Uses per 1,000 words'),
        cell: (g) => ({ content: ratePair(g, maxRate), title: `Competitors (median): ${g.theirRate} per 1,000 words\nYour page: ${g.yours ? g.yourRate : 0} per 1,000 words` })
      },
      {
        label: 'Status',
        head: plainHead('Status'),
        cell: (g) => (g.status === 'missing' ? statusPill('poor', 'Missing') : statusPill('warning', 'Underused'))
      }
    ]
  });
  const scroll = el('div', 'table-scroll terms-scroll compare-scroll');
  scroll.appendChild(table);
  return [rateLegend(), scroll];
}

function chipList<T>(id: string, items: T[], text: (item: T) => string): void {
  const ul = byId(id);
  ul.replaceChildren(...items.map((it) => el('li', 'place-chip', text(it))));
  const block = ul.closest<HTMLElement>('.compare-block');
  if (block) block.hidden = !items.length;
}

function closeCompetitorContext(): void {
  state.compareContextKey = null;
  byId('compare-context').hidden = true;
}

/** Example sentences from each competitor that uses a gap term. */
function openCompetitorContext(gap: Gap): void {
  state.compareContextKey = gap.key;
  const ok = fetchedCompetitors();
  byId('compare-context').hidden = false;
  byId('compare-context-title').textContent = `How competitors use “${gap.term}”`;
  const items: HTMLLIElement[] = [];
  for (const ci of gap.competitors) {
    const c = ok[ci];
    for (const item of concordance(c.source, gap.term, { stem: true, limit: 2 }).items) {
      const li = el('li');
      li.appendChild(el('span', 'context-source', `${c.label} (${hostOf(c.url)}): `));
      appendMarked(li, item);
      items.push(li);
    }
  }
  if (!items.length) items.push(el('li', 'panel-empty', 'No example sentences found.'));
  byId('compare-context-list').replaceChildren(...items);
}

export function renderComparison(): void {
  const card = byId('compare-card');
  const cmp = state.comparison;
  const failed = state.competitors.filter((c) => c.error !== undefined).length;
  card.hidden = !cmp && !failed;
  if (card.hidden) return;
  const fetched = state.competitors.length - failed;
  byId('compare-count').textContent = `${plural(fetched, 'competitor')}${failed ? `, ${failed} couldn’t be fetched` : ''}`;

  pagesTable(cmp);

  byId('compare-gap-note').textContent = cmp
    ? `Terms used at least twice by ${cmp.need} or more of the ${plural(cmp.competitorCount, 'competitor')}, which your page doesn’t use or uses far less. Select one to see how competitors use it.`
    : '';
  const gaps = byId('compare-gaps');
  byId('btn-copy-gaps').hidden = !cmp?.gaps.length;
  if (cmp?.gaps.length) gaps.replaceChildren(...gapsTable(cmp));
  else if (cmp) gaps.replaceChildren(el('p', 'panel-empty', 'No gaps: your page already covers the topics most competitors share.'));
  else gaps.replaceChildren();

  chipList('compare-entities', cmp?.entityGaps ?? [], (e) => `${e.name} (${e.type.toLowerCase()}, ${e.competitors.length} of ${cmp?.competitorCount})`);
  chipList('compare-strengths', cmp?.strengths ?? [], (s) => `${s.term} (${s.yours})`);

  // Keep the open examples if the term is still a gap after re-analysis
  const open = cmp?.gaps.find((g) => g.key === state.compareContextKey);
  if (open) openCompetitorContext(open);
  else byId('compare-context').hidden = true;
}

export function initComparison(): void {
  byId('btn-close-compare-context').addEventListener('click', closeCompetitorContext);
  byId('btn-copy-gaps').addEventListener('click', () => {
    const gaps = state.comparison?.gaps ?? [];
    if (gaps.length) copyText(gaps.map((g) => g.term).join('\n'), `Copied ${plural(gaps.length, 'gap term')}, one per line`);
  });
}
