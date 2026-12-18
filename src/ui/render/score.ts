/** Shared pieces for showing scores and checks. */
import type { Check, CheckGroup, CheckStatus } from '../../core';
import { el } from '../dom';
import { STATUS_SYMBOL, STATUS_TEXT } from '../labels';

export type Band = 'good' | 'warning' | 'poor';

export function scoreBand(score: number): { band: Band; label: string } {
  if (score >= 80) return { band: 'good', label: 'Good' };
  if (score >= 60) return { band: 'warning', label: 'Fair' };
  return { band: 'poor', label: 'Needs work' };
}

/** The id of a check's element, so "What to fix first" can link to it. */
export const checkElementId = (group: CheckGroup, id: string): string => `check-${group}-${id}`;

/** "72/100" beside a card title, coloured by band; empty when the group wasn't scored. */
export function setGroupScore(node: HTMLElement, score: number | null | undefined): void {
  const scored = typeof score === 'number';
  node.textContent = scored ? `${score}/100` : '';
  node.className = scored ? `group-score ${scoreBand(score).band}` : 'group-score';
  if (scored) node.title = scoreBand(score).label;
}

export function statusPill(status: CheckStatus | Band, text = STATUS_TEXT[status]): HTMLSpanElement {
  const pill = el('span', `status-pill ${status}`);
  if (status in STATUS_SYMBOL) pill.appendChild(el('span', 'status-symbol', STATUS_SYMBOL[status as CheckStatus]));
  pill.append(text);
  return pill;
}

/** One check in a list: status icon, label, value, and what to do about it. */
export function checkItem(c: Check, group: CheckGroup, showDetail = true): HTMLLIElement {
  const li = el('li', `check-item status-${c.status}`);
  li.id = checkElementId(group, c.id);
  const icon = el('span', 'check-status', STATUS_SYMBOL[c.status]);
  icon.setAttribute('role', 'img');
  icon.setAttribute('aria-label', STATUS_TEXT[c.status]);
  const body = el('div', 'check-body');
  const head = el('div', 'check-head');
  head.append(el('span', 'check-label', c.label), el('span', 'check-value', c.value));
  body.appendChild(head);
  if (c.recommendation) body.appendChild(el('p', 'check-rec', c.recommendation));
  // Passing checks keep their explanation in a tooltip to keep the list short
  if (c.status === 'good') li.title = c.detail;
  else if (showDetail && c.detail) body.appendChild(el('p', 'check-detail', c.detail));
  li.append(icon, body);
  return li;
}
