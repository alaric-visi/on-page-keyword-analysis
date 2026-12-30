/** What surrounds the graph's canvas: the topic legend, the counts, the search suggestions and the text alternative. */
import { fmt, plural } from '../../shared/format';
import { button, byId, el, listItem } from '../dom';
import type { Scene } from './model';
import { topicColour, type Theme } from './palette';

function swatch(colour?: string): HTMLElement {
  const node = el('span', colour ? 'cluster-swatch' : 'cluster-swatch hollow');
  if (colour) node.style.background = colour;
  node.setAttribute('aria-hidden', 'true');
  return node;
}

/** The topics as buttons that show one on its own, then how many terms aren't in a topic. */
export function renderLegend(scene: Scene | null, theme: Theme, isolated: number | null, onPick: (topic: number) => void): void {
  const items = (scene?.topics ?? []).map((t) => {
    const alone = isolated === t.index;
    const btn = button('legend-topic', '', () => onPick(t.index));
    btn.setAttribute('aria-pressed', String(alone));
    btn.setAttribute('aria-label', `${t.name}: ${plural(t.members.length, 'term')}. Show only this topic`);
    btn.title = alone ? 'Show every topic' : 'Show only this topic';
    btn.append(swatch(topicColour(theme, t.index)), el('span', 'legend-name', t.name), el('span', 'legend-count', fmt(t.members.length)));
    return listItem('', btn);
  });
  if (scene?.loose.length) {
    items.push(listItem('legend-loose', swatch(), el('span', 'legend-name', 'Not in a topic'), el('span', 'legend-count', fmt(scene.loose.length))));
  }
  if (scene && !scene.topics.length) items.unshift(listItem('legend-empty', 'No topics: too few terms share sentences.'));
  byId('cluster-legend').replaceChildren(...items);
}

/** "30 terms · 52 links · 4 topics (6 weaker links hidden)". */
export function statsText(scene: Scene | null, minStrength: number): string {
  if (!scene) return '';
  const shown = scene.links.filter((l) => l.strength >= minStrength).length;
  const hidden = scene.links.length - shown;
  const parts = [plural(scene.nodes.length, 'term'), plural(shown, 'link'), plural(scene.topics.length, 'topic')];
  return `${parts.join(' · ')}${hidden ? ` (${plural(hidden, 'weaker link')} hidden)` : ''}`;
}

export function renderStats(scene: Scene | null, minStrength: number): void {
  byId('graph-stats').textContent = statsText(scene, minStrength);
  byId('graph-strength-value').textContent = minStrength ? `≥ ${minStrength.toFixed(2)}` : 'All';
}

/** Search suggestions: every graphed term. */
export function renderSuggestions(scene: Scene | null): void {
  byId('graph-terms').replaceChildren(...(scene?.nodes ?? []).map((n) => Object.assign(el('option'), { value: n.word })));
}

/** The graph in words, for screen readers. */
export function renderTextAlternative(canvas: HTMLCanvasElement, scene: Scene | null): void {
  if (!scene) return;
  canvas.setAttribute('aria-label', `Graph of ${plural(scene.nodes.length, 'term')} in ${plural(scene.topics.length, 'topic')}. Use the arrow keys to move between terms.`);
  const topics = scene.topics.map((t, i) => `Topic ${i + 1}, ${t.name}: ${t.members.map((n) => n.word).join(', ')}`);
  if (scene.loose.length) topics.push(`Not in a topic: ${scene.loose.map((n) => n.word).join(', ')}`);
  byId('graph-summary').textContent = `Terms linked by the sentences they share. ${topics.join('. ')}. The table view lists the same terms.`;
}
