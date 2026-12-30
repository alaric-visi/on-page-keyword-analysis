/** How a graphed term reads in the tooltip and to screen readers. */
import type { TermSet } from '../../core';
import { capitalise, clamp, plural } from '../../shared/format';
import { el } from '../dom';
import { otherEnd, type GNode, type Scene } from './model';
import { topicColour, type Theme } from './palette';
import type { ViewState } from './renderer';

const TOP_LINKS = 4;

/** Which counts to describe: they differ per term set. */
export interface TermDisplay {
  set: TermSet;
  showIntent: boolean;
}

/** A term's counts, other forms and intent, one line each. */
function termLines(n: GNode, { set, showIntent }: TermDisplay): string[] {
  const out: string[] = [];
  if (set === 'related') out.push(`${plural(n.freq, 'use')} near the top keywords`, `${n.lift}× more likely there than by chance`);
  else if (set === 'entities') out.push(plural(n.freq, 'mention'));
  else out.push(`Used ${plural(n.freq, 'time')}${typeof n.density === 'number' ? `, ${n.density.toFixed(2)}% of words` : ''}`);
  if (n.forms && n.forms.length > 1) out.push(`Also: ${n.forms.slice(1, 4).join(', ')}`);
  if (showIntent && n.intent) out.push(`${capitalise(n.intent)} intent signal`);
  return out;
}

/** The words of a term's strongest links, leaving out links weaker than `minStrength`. */
const topLinked = (n: GNode, minStrength = 0): string =>
  n.links.filter((l) => l.strength >= minStrength).slice(0, TOP_LINKS).map((l) => otherEnd(l, n).word).join(', ');

/** A sentence about a term for screen readers. */
export function describeNode(n: GNode, scene: Scene | null, display: TermDisplay): string {
  const topic = scene?.topics[n.topic];
  const linked = topLinked(n);
  const parts = [n.word, ...termLines(n, display), topic ? `Topic: ${topic.name}` : 'Not in a topic'];
  if (linked) parts.push(`Linked to ${linked}`);
  return `${parts.join('. ')}.`;
}

function tooltipRows(n: GNode, scene: Scene | null, theme: Theme, minStrength: number, display: TermDisplay): Node[] {
  const topicRow = el('div', 'tooltip-row tooltip-topic');
  const dot = el('span', `tooltip-swatch${n.topic < 0 ? ' hollow' : ''}`);
  dot.style.background = n.topic >= 0 ? topicColour(theme, n.topic) : 'transparent';
  topicRow.append(dot, scene?.topics[n.topic]?.name ?? 'Not in a topic');
  const linked = topLinked(n, minStrength);
  return [
    el('div', 'tooltip-title', n.word),
    ...termLines(n, display).map((line) => el('div', 'tooltip-row', line)),
    topicRow,
    ...(linked ? [el('div', 'tooltip-row', `Linked: ${linked}`)] : []),
    el('div', 'tooltip-hint', n.pinned ? 'Pinned · double-click to release' : 'Click for context · drag to pin')
  ];
}

/** Fill the tooltip for a term and place it above the term, or below when there's no room. */
export function showTooltip(tip: HTMLElement, n: GNode, scene: Scene | null, theme: Theme, view: ViewState, display: TermDisplay): void {
  tip.replaceChildren(...tooltipRows(n, scene, theme, view.minStrength, display));
  tip.hidden = false;

  const t = view.transform;
  const y = t.applyY(n.y);
  const gap = n.r * t.k + 10;
  const below = y - gap - tip.offsetHeight < 4;
  const half = tip.offsetWidth / 2;
  tip.classList.toggle('below', below);
  tip.style.left = `${clamp(t.applyX(n.x), half + 6, Math.max(half + 6, view.width - half - 6))}px`;
  tip.style.top = `${below ? y + gap : y - gap}px`;
}
