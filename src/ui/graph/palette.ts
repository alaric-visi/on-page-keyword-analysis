/**
 * Graph colours. They come from CSS custom properties, so the stylesheet stays the single source.
 *
 * Topic hues are the first three slots of a categorical palette validated on the graph's
 * surface for every pair (any two topics can sit side by side): each pair stays distinct with
 * colour-blindness and at normal vision. No fourth hue passes with the others, so further
 * topics fold into the neutral colour. Every topic is also outlined and named on the canvas,
 * so colour is never the only way to tell topics apart.
 */
import { cssVar } from '../dom';

export interface Theme {
  topics: string[];
  neutral: string;
  surface: string;
  text: string;
  muted: string;
  /** Lines between terms in different topics. */
  link: string;
  focus: string;
  font: string;
}

export function readTheme(fontSource: Element): Theme {
  return {
    topics: [1, 2, 3].map((i) => cssVar(`--topic-${i}`, ['#2f5fa8', '#ea6a2c', '#159a80'][i - 1])),
    neutral: cssVar('--topic-other', '#85817a'),
    surface: cssVar('--graph-surface', '#ffffff'),
    text: cssVar('--text', '#21201e'),
    muted: cssVar('--text-muted', '#55534f'),
    link: cssVar('--graph-link', '#8f8b84'),
    focus: cssVar('--focus', '#21201e'),
    font: getComputedStyle(fontSource).fontFamily || 'sans-serif'
  };
}

/** A topic's colour: its own hue for the first three, neutral after that and for no topic. */
export const topicColour = (theme: Theme, topic: number): string => (topic >= 0 && topic < theme.topics.length ? theme.topics[topic] : theme.neutral);

/** The same as a CSS value, for the table, cloud and legend. */
export const topicCssColour = (topic: number): string => (topic >= 0 && topic < 3 ? `var(--topic-${topic + 1})` : 'var(--topic-other)');

/** #rrggbb with an alpha. */
export function withAlpha(hex: string, alpha: number): string {
  const m = hex.trim().match(/^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
  if (!m) return hex;
  return `rgba(${parseInt(m[1], 16)}, ${parseInt(m[2], 16)}, ${parseInt(m[3], 16)}, ${alpha})`;
}
