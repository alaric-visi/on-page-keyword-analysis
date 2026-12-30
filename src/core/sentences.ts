/** Sentences of a source, tokenised once and shared by analysis, concordance and comparison. */
import { splitSentences, tokensOf, type Token } from './text/tokens';
import type { Block, Source } from './types';

export interface Sentence {
  text: string;
  toks: readonly Token[];
  /** Running prose (paragraphs and longer list items), as opposed to headings and table cells. */
  prose: boolean;
}

/** Whether a block is running prose, which the readability measures count: paragraphs and list items of five words or more. */
export const isProse = (b: Block): boolean => b.type === 'para' || (b.type === 'list' && b.text.split(' ').length >= 5);

const cache = new WeakMap<Source, Sentence[]>();

/**
 * The source's sentences in document order. Block boundaries are hard
 * boundaries. Cached per source object, so sources should be treated as immutable.
 */
export function sentencesOf(source: Source): Sentence[] {
  let sentences = cache.get(source);
  if (!sentences) {
    sentences = [];
    for (const b of source.blocks || []) {
      const prose = isProse(b);
      for (const text of splitSentences(b.text)) {
        const toks = tokensOf(text);
        if (toks.length) sentences.push({ text, toks, prose });
      }
    }
    cache.set(source, sentences);
  }
  return sentences;
}
