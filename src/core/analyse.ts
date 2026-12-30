/** The analysis pipeline: a source and options in, results out. */
import { contentChecks } from './checks/content';
import { onPageChecks } from './checks/onpage';
import { analyseTarget, keywordUse } from './checks/target';
import { extractEntities } from './entities';
import { GRAPH_NODES, entityPairs, termGraph, termPairs } from './graph';
import { classifyPageIntent } from './intent';
import { attachPlaces, buildPlacement, placementFields, serpPreview } from './placement';
import { buildScore } from './scoring';
import { sentencesOf } from './sentences';
import { attachSpread, countTerms, rankTerms, type TermCounts } from './terms';
import { READING_WPM, analyzeReadingLevel, longestSentences, movingTTR } from './text/readability';
import type { Block, HttpInfo, HttpSummary, KeywordUse, OnPageSummary, Options, OptionsInput, PageData, ReadingLevel, Results, Source, Stats } from './types';
import { byCount, collapse } from './util';

const MIN_CHARACTERS = 200;
const MIN_CONTENT_WORDS = 10;
export const MAX_SECONDARY = 4;
const MAX_LONG_SENTENCES = 5;

function clampInt(v: unknown, lo: number, hi: number, dflt: number): number {
  const n = Number.parseInt(String(v), 10);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
}

const keywordText = (v: unknown): string => collapse(v).slice(0, 100);

/** Secondary keywords from a list or comma-separated text: distinct, not the target, at most MAX_SECONDARY. */
function secondaryKeywords(input: unknown, target: string): string[] {
  const items = Array.isArray(input) ? input : String(input ?? '').split(/[,;\n]+/);
  const seen = new Set([target.toLowerCase()]);
  const out: string[] = [];
  for (const item of items) {
    const term = keywordText(item);
    if (!term || seen.has(term.toLowerCase())) continue;
    seen.add(term.toLowerCase());
    out.push(term);
    if (out.length === MAX_SECONDARY) break;
  }
  return out;
}

export function normaliseOptions(opts: OptionsInput = {}): Options {
  const target = keywordText(opts.target);
  return {
    removeStopwords: opts.removeStopwords !== false,
    stemWords: !!opts.stemWords,
    maxKeywords: clampInt(opts.maxKeywords, 5, 100, 20),
    minWordLength: clampInt(opts.minWordLength, 1, 10, 2),
    minPhraseWords: clampInt(opts.minPhraseWords, 1, 3, 1),
    graphNodes: clampInt(opts.graphNodes, GRAPH_NODES.min, GRAPH_NODES.max, GRAPH_NODES.default),
    target,
    secondary: secondaryKeywords(opts.secondary, target)
  };
}

function summariseHttp(http: HttpInfo): HttpSummary {
  return {
    status: http.status,
    statusText: http.statusText || '',
    requestedUrl: http.requestedUrl || null,
    finalUrl: http.finalUrl,
    redirects: http.redirects || [],
    headers: http.headers || {},
    timing: http.timing || {},
    bytes: http.bytes || 0,
    transferBytes: http.transferBytes || 0,
    truncated: !!http.truncated
  };
}

function onPageSummary(source: Source, page: PageData, blocks: readonly Block[]): OnPageSummary {
  return {
    headAvailable: page.headAvailable,
    serp: serpPreview(source, blocks),
    outline: blocks.filter((b) => b.type === 'heading' && b.level > 0).map((b) => ({ level: b.level, text: b.text })),
    schemaTypes: page.schema.types,
    images: { total: page.images.total, missingAlt: page.images.missingAlt },
    links: page.links,
    pageWords: page.pageWords
  };
}

function buildStats(counts: TermCounts, reading: ReadingLevel, mattr: number, page: PageData | null): Stats {
  return {
    wordsProcessed: counts.totalWords,
    uniqueWords: counts.uniqueWords,
    contentWords: counts.contentWords,
    uniqueContentWords: counts.canon.size,
    repeatedPhrases: counts.repeatedPhrases,
    extractionTime: 0,
    readingScore: reading.score,
    readingLevel: reading.level,
    gradeLevel: reading.grade,
    avgSentenceLength: reading.avgSentenceLength,
    longSentences: reading.longSentences,
    wordVariety: Math.round(mattr * 1000) / 1000,
    avgWordLength: counts.avgWordLength,
    sentenceCount: reading.sentences,
    readingMinutes: Math.round((counts.totalWords / READING_WPM) * 10) / 10,
    pageWords: page ? page.pageWords : null
  };
}

/**
 * Analyse a source with options. Scored metrics are computed on a canonical
 * token stream that doesn't depend on the display options (stop words,
 * stemming, list sizes). Throws when there's too little text to analyse.
 */
export function analyse(source: Source, input: OptionsInput = {}): Results {
  const options = normaliseOptions(input);
  const blocks = source.blocks || [];
  const charCount = blocks.reduce((n, b) => n + b.text.length, 0);
  if (charCount < MIN_CHARACTERS) {
    throw new Error(`Not enough text to analyse (${charCount} characters found). Check that the page has readable body text, or paste the article into Text mode.`);
  }

  const sentences = sentencesOf(source);
  const counts = countTerms(sentences, options);
  if (counts.contentWords < MIN_CONTENT_WORDS) {
    throw new Error(`Not enough meaningful words to analyse (${counts.contentWords} found). Try a longer page or passage.`);
  }
  const { totalWords } = counts;
  const { keywords, phrases, related } = rankTerms(counts, options);

  // Canonical metrics (independent of display options)
  const reading = analyzeReadingLevel(sentences);
  const topContent = byCount(counts.canon);
  const [topWord, topUses] = topContent[0];
  const mattr = movingTTR(counts.canonSeq, 50);
  const page = source.page || null;
  const url = source.url || null;
  const http = source.http || null;

  const pageIntent = classifyPageIntent({
    page,
    blocks,
    url,
    title: page?.headAvailable ? page.title.text : source.title || '',
    contentWords: totalWords,
    text: blocks.map((b) => b.text).join('\n')
  });

  // Checks and score
  const { target } = options;
  const fields = placementFields(source, blocks);
  const targetResult = target ? analyseTarget(target, { sentences, totalWords, fields, pageIntent, topWord }) : null;
  const secondary = options.secondary.map((term) => keywordUse(term, { sentences, totalWords, fields })).filter((k): k is KeywordUse => k !== null);
  const score = buildScore({
    content: contentChecks({ reading, words: totalWords, mattr, topWord, topDensity: (topUses / totalWords) * 100, topWords: topContent.slice(0, 3).map(([w]) => w) }),
    onPage: page ? onPageChecks(page, { blocks, contentWords: totalWords, url, target, http }) : null,
    target: targetResult ? targetResult.checks : null
  });

  // Term details and graphs
  attachPlaces(keywords.concat(phrases), fields);
  attachSpread([keywords, phrases, related], counts.sentences, totalWords);
  const entities = extractEntities(sentences, totalWords);
  const [frequencyPairs, phrasePairs, relatedPairs] = termPairs([keywords, phrases, related], counts.sentences, options.graphNodes);

  return {
    url: source.label || 'Pasted Text',
    title: source.title || '',
    via: source.via || null,
    timestamp: new Date().toISOString(),
    options,
    stats: buildStats(counts, reading, mattr, page),
    score,
    pageIntent,
    onPage: page ? onPageSummary(source, page, blocks) : null,
    placement: page || targetResult || secondary.length
      ? buildPlacement(fields, keywords, targetResult ? target : '', secondary.map((k) => k.term))
      : null,
    target: targetResult,
    secondary,
    longSentences: longestSentences(sentences, MAX_LONG_SENTENCES).map((s) => ({ text: s.text, words: s.toks.length })),
    highFrequencyKeywords: keywords,
    keyPhrases: phrases,
    relatedTerms: related,
    entities: entities.map(({ sentences: _s, ...e }) => e),
    http: http ? summariseHttp(http) : null,
    graphs: {
      frequency: termGraph(keywords, frequencyPairs),
      phrase: termGraph(phrases, phrasePairs),
      related: termGraph(related, relatedPairs),
      entities: termGraph(entities, entityPairs(entities, options.graphNodes))
    }
  };
}
