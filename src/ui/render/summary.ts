/** Summary card: title, source, page score, group scores, quick facts and what to fix first. */
import type { CheckGroup, Recommendation, Results, Source } from '../../core';
import { capitalise, fmt, plural } from '../../shared/format';
import { byId, el, externalLink } from '../dom';
import { signed } from '../history';
import { GROUP_LABELS } from '../labels';
import { state } from '../state';
import { jumpTo, jumpToSection } from '../sections';
import { checkElementId, scoreBand, statusPill } from './score';

const RECS_VISIBLE = 5;
const GROUP_ORDER: CheckGroup[] = ['content', 'onPage', 'target'];
const GROUP_ANCHORS: Record<CheckGroup, string> = { content: '#content-card', onPage: '#onpage-card', target: '#placement-card' };
const GROUP_HINTS: Record<CheckGroup, string> = { content: '', onPage: 'needs a URL or pasted HTML', target: 'add one in the options' };

function sourceLine(r: Results, source: Source | null): (string | Node)[] {
  if (source?.kind !== 'url' || !source.url) return [source?.label === 'Pasted HTML' ? 'Pasted HTML' : 'Pasted text'];
  const bits: string[] = [];
  if (source.via) bits.push(`fetched via ${source.via}`);
  if (r.http) {
    bits.push(`${r.http.status}${r.http.statusText ? ` ${r.http.statusText}` : ''}`);
    if (r.http.redirects.length) bits.push(`after ${plural(r.http.redirects.length, 'redirect')}`);
    if (typeof r.http.timing.ttfbMs === 'number') bits.push(`${fmt(r.http.timing.ttfbMs)} ms`);
  }
  const link = externalLink('summary-link', source.url, source.url);
  return bits.length ? [link, ` (${bits.join(', ')})`] : [link];
}

/** A group's score as a labelled bar that jumps to its checks; unscored groups say why. */
function groupTile(r: Results, name: CheckGroup): HTMLElement {
  const g = r.score.groups[name];
  if (!g || g.score === null) {
    const tile = el('div', 'group-tile muted');
    tile.append(el('span', 'group-tile-label', GROUP_LABELS[name]), el('span', 'group-tile-hint', GROUP_HINTS[name]));
    return tile;
  }
  const { band, label } = scoreBand(g.score);
  const tile = el('a', `group-tile ${band}`);
  tile.href = GROUP_ANCHORS[name];
  tile.setAttribute('aria-label', `${GROUP_LABELS[name]}: ${g.score} out of 100, ${label.toLowerCase()}. Go to the checks.`);
  const value = el('span', 'group-tile-value', String(g.score));
  value.appendChild(el('small', '', '/100'));
  const bar = el('span', 'group-tile-bar');
  const fill = el('span');
  fill.style.setProperty('--value', String(g.score));
  bar.appendChild(fill);
  tile.append(el('span', 'group-tile-label', GROUP_LABELS[name]), value, bar);
  tile.addEventListener('click', (e) => {
    const section = document.querySelector<HTMLElement>(GROUP_ANCHORS[name]);
    if (!section) return;
    e.preventDefault();
    jumpToSection(section);
  });
  return tile;
}

/** The element a recommendation came from: the check itself, or its section. */
function checkTarget(rec: Recommendation): HTMLElement | null {
  return document.getElementById(checkElementId(rec.group, rec.checkId)) ?? document.querySelector<HTMLElement>(GROUP_ANCHORS[rec.group]);
}

function fixCard(rec: Recommendation, hidden: boolean): HTMLLIElement {
  const li = el('li', `fix-card ${rec.status}`);
  li.hidden = hidden;
  const meta = el('div', 'fix-meta');
  meta.append(statusPill(rec.status), el('span', '', GROUP_LABELS[rec.group]));
  const jump = el('a', 'fix-jump', 'Go to check');
  jump.href = `#${checkElementId(rec.group, rec.checkId)}`;
  jump.insertAdjacentHTML('beforeend', '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>');
  jump.addEventListener('click', (e) => {
    e.preventDefault();
    const target = checkTarget(rec);
    if (target) jumpTo(target, target, true);
  });
  const text = el('p', 'fix-text', rec.text);
  text.id = `fix-${rec.group}-${rec.checkId}`;
  jump.setAttribute('aria-describedby', text.id);
  li.append(meta, text, jump);
  return li;
}

function renderRecommendations(recs: Recommendation[]): void {
  byId('recommendations-list').replaceChildren(...recs.map((rec, i) => fixCard(rec, !state.recsExpanded && i >= RECS_VISIBLE)));
  byId('recommendations-box').hidden = !recs.length;
  const more = byId('btn-more-recs');
  const extra = recs.length - RECS_VISIBLE;
  more.hidden = extra <= 0;
  more.textContent = state.recsExpanded ? 'Show fewer' : `Show ${extra} more`;
  more.setAttribute('aria-expanded', String(state.recsExpanded));
}

export function renderSummary(r: Results): void {
  byId('summary-title').textContent = r.title || (state.source?.kind === 'url' ? r.url : 'Pasted text');
  byId('summary-source').replaceChildren(...sourceLine(r, state.source));

  const { band, label } = scoreBand(r.score.overall);
  const gauge = byId('score-gauge');
  gauge.className = `score-gauge ${band}`;
  gauge.setAttribute('aria-label', `Page score ${r.score.overall} out of 100: ${label.toLowerCase()}`);
  gauge.style.setProperty('--score', String(r.score.overall));
  byId('seo-score-num').textContent = String(r.score.overall);
  byId('seo-score-label').textContent = label;
  byId('score-groups').replaceChildren(...GROUP_ORDER.map((name) => groupTile(r, name)));

  const st = r.stats;
  byId('fact-words').textContent = fmt(st.wordsProcessed);
  byId('fact-time').textContent = st.readingMinutes < 1 ? 'Under 1 min' : `${Math.round(st.readingMinutes)} min`;
  byId('fact-readability').replaceChildren(String(st.readingScore), el('span', 'fact-sub', st.readingLevel.toLowerCase()));
  byId('fact-grade').textContent = st.gradeLevel.toFixed(1);
  const pi = r.pageIntent;
  byId('fact-intent').replaceChildren(el('span', `intent-text-${pi.intent}`, capitalise(pi.intent)));
  const evidence = byId('page-intent');
  evidence.textContent = pi.evidence.length ? `Page intent is based on ${pi.evidence.join('; ')}.` : '';
  evidence.hidden = !pi.evidence.length;

  renderRecommendations(r.score.recommendations);
  renderScoreChange(r);
}

/** The change since the last run of this page and target keyword. */
function renderScoreChange(r: Results): void {
  const node = byId('score-change');
  const prev = state.previousRun;
  node.hidden = !prev;
  if (!prev) return;
  const change = r.score.overall - prev.score;
  const when = new Date(prev.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  node.className = `score-change ${change > 0 ? 'up' : change < 0 ? 'down' : 'same'}`;
  const arrow = change > 0 ? '▲' : change < 0 ? '▼' : '●';
  const icon = el('span', 'score-change-icon', arrow);
  icon.setAttribute('aria-hidden', 'true');
  const what = change ? `${signed(change)} ${Math.abs(change) === 1 ? 'point' : 'points'}` : 'No change';
  node.replaceChildren(icon, el('strong', '', what), ` since the last run (${prev.score} on ${when})`);
}

export function initSummary(): void {
  byId('btn-more-recs').addEventListener('click', () => {
    state.recsExpanded = !state.recsExpanded;
    if (state.results) renderRecommendations(state.results.score.recommendations);
  });
}
