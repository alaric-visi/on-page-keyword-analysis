/**
 * The keyword analysis engine: text extraction, term statistics, checks and
 * scores, term graphs, concordance and competitor comparison. No DOM access
 * beyond an injectable DOMParser for HTML extraction.
 */
export { MAX_SECONDARY, analyse, normaliseOptions } from './analyse';
export { compareSources } from './compare';
export { concordance, markTerm, type ConcordanceOptions } from './concordance';
export { extractFromHTML, type ExtractEnv } from './extract/html';
export { blocksFromPlainText, looksLikeHTML, sourceFromText } from './extract/text';
export { GRAPH_NODES, louvain } from './graph';
export { classifyPageIntent, classifySearchIntent } from './intent';
export { PLACEMENT_COLUMNS } from './placement';
export { STATUS_ORDER } from './scoring';
export { isProse } from './sentences';
export { SPREAD_BINS } from './spread';
export { porter2 } from './text/porter2';
export { LONG_SENTENCE_WORDS, countSyllables, movingTTR } from './text/readability';
export { splitSentences, wordsOf } from './text/tokens';
export { validateUrl, type UrlCheck } from './url';
export type * from './types';
