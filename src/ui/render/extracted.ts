/** "What was analysed": text statistics, HTTP details and the extracted text itself. */
import { LONG_SENTENCE_WORDS, markTerm, splitSentences, wordsOf, type Block, type ConcordanceOptions, type Results } from '../../core';
import { fmt, plural } from '../../shared/format';
import { appendMarked, byId, el } from '../dom';
import { jumpTo } from '../sections';
import { state } from '../state';

/** Blocks shown in the extracted text; very long pages are cut off. */
const MAX_BLOCKS = 3000;

const kb = (bytes: number) => `${fmt(Math.round(bytes / 1024))} KB`;

/** The term highlighted in the text: the one shown in the keyword context panel. */
export interface TextHighlight extends Pick<ConcordanceOptions, 'stem' | 'also'> {
  term: string;
}

let highlight: TextHighlight | null = null;
/** The long sentences' elements, by their text, for "Show in text". */
const longSentenceNodes = new Map<string, HTMLElement>();

const details = () => byId<HTMLDetailsElement>('extracted-details');
const showLong = () => byId<HTMLInputElement>('check-long-sentences').checked;

export function renderExtracted(r: Results): void {
  const source = state.source;
  const card = byId('extracted-card');
  card.hidden = !source;
  if (!source) return;
  const st = r.stats;
  const facts: Record<string, string> = {
    'stat-words': fmt(st.wordsProcessed),
    'stat-unique': fmt(st.uniqueWords),
    'stat-sentences': fmt(st.sentenceCount),
    'stat-sentence-length': `${st.avgSentenceLength} words`,
    'stat-wordlen': `${st.avgWordLength.toFixed(1)} letters`,
    'stat-share': st.pageWords ? `${Math.min(100, Math.round((st.wordsProcessed / st.pageWords) * 100))}%` : '—',
    'stat-time': `${st.extractionTime.toFixed(2)}s`
  };
  const h = r.http;
  byId('stat-http-row').hidden = !h;
  if (h) {
    Object.assign(facts, {
      'stat-status': `${h.status}${h.statusText ? ` ${h.statusText}` : ''}`,
      'stat-ttfb': typeof h.timing.ttfbMs === 'number' ? `${fmt(h.timing.ttfbMs)} ms` : '—',
      'stat-size': `${kb(h.bytes)}${h.truncated ? ' (cut off)' : ''}`,
      'stat-transfer': h.transferBytes ? kb(h.transferBytes) : '—',
      'stat-final': h.finalUrl
    });
  }
  for (const [id, text] of Object.entries(facts)) byId(id).textContent = text;
  byId('extracted-summary').textContent = `(${plural(source.blocks.length, 'block')})`;
  state.extractedRendered = false;
  if (details().open) fillExtracted();
}

/** Running prose, as the readability measures count it. */
const isProse = (b: Block) => b.type === 'para' || (b.type === 'list' && b.text.split(' ').length >= 5);

/** A block's text sentence by sentence: long sentences marked, uses of the highlighted term picked out. */
function appendSentences(parent: HTMLElement, b: Block, longest: ReadonlySet<string>): void {
  const prose = isProse(b);
  const markLong = showLong();
  splitSentences(b.text).forEach((sentence, i) => {
    if (i) parent.append(' ');
    const words = prose || longest.has(sentence) ? wordsOf(sentence).length : 0;
    const long = markLong && (longest.has(sentence) || (prose && words > LONG_SENTENCE_WORDS));
    const marks = highlight ? markTerm(sentence, highlight.term, highlight) : [];
    if (!long) {
      appendMarked(parent, { text: sentence, marks });
      return;
    }
    const span = el('span', 'long-sentence');
    span.title = `${words} words`;
    span.tabIndex = -1;
    appendMarked(span, { text: sentence, marks });
    parent.appendChild(span);
    longSentenceNodes.set(sentence, span);
  });
}

function blockNode(b: Block, longest: ReadonlySet<string>): HTMLElement {
  if (b.type === 'heading') {
    const level = b.level || 2;
    const h = el(level <= 1 ? 'h3' : level === 2 ? 'h4' : 'h5', 'extracted-heading');
    h.append(el('span', 'extracted-level', b.level ? `H${b.level}` : 'Heading'), ' ');
    appendSentences(h, b, longest);
    return h;
  }
  const p = el(b.type === 'list' ? 'li' : 'p', b.type === 'cell' ? 'extracted-cell' : '');
  appendSentences(p, b, longest);
  return p;
}

function renderLegend(): void {
  byId('extracted-legend').textContent = highlight
    ? `Uses of “${highlight.term}” are highlighted.`
    : 'Select a keyword to highlight its uses here.';
}

/** The extracted text is built only when it's open: it can be thousands of blocks. */
function fillExtracted(): void {
  const source = state.source;
  if (state.extractedRendered || !source) return;
  const longest = new Set((state.results?.longSentences ?? []).map((s) => s.text));
  longSentenceNodes.clear();
  const nodes: HTMLElement[] = [];
  let list: HTMLUListElement | null = null;
  for (const b of source.blocks.slice(0, MAX_BLOCKS)) {
    if (b.type === 'list') {
      if (!list) {
        list = el('ul', 'extracted-list');
        nodes.push(list);
      }
      list.appendChild(blockNode(b, longest));
      continue;
    }
    list = null;
    nodes.push(blockNode(b, longest));
  }
  if (source.blocks.length > MAX_BLOCKS) {
    nodes.push(el('p', 'extracted-more', `Showing the first ${fmt(MAX_BLOCKS)} of ${fmt(source.blocks.length)} blocks.`));
  }
  byId('extracted-body').replaceChildren(...nodes);
  renderLegend();
  state.extractedRendered = true;
}

/** Highlight a term's uses in the text (or none). Redraws the text only if it's open. */
export function setTextHighlight(next: TextHighlight | null): void {
  if (highlight?.term === next?.term && highlight?.stem === next?.stem) return;
  highlight = next;
  state.extractedRendered = false;
  if (details().open) fillExtracted();
}

/** Open the extracted text at a sentence and flash it. */
export function showSentence(text: string): void {
  const d = details();
  if (!showLong()) {
    byId<HTMLInputElement>('check-long-sentences').checked = true;
    state.extractedRendered = false;
  }
  d.open = true;
  fillExtracted();
  const node = longSentenceNodes.get(text);
  // Scrolling into view moves the text box and the page together
  if (node) jumpTo(node, node, true);
}

export function initExtracted(): void {
  details().addEventListener('toggle', () => {
    if (details().open) fillExtracted();
  });
  byId('check-long-sentences').addEventListener('change', () => {
    state.extractedRendered = false;
    fillExtracted();
  });
}
