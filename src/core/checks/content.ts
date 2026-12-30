/** Content checks: readability, depth, word variety and keyword repetition. */
import { LONG_SENTENCE_WORDS } from '../text/readability';
import type { Check, ReadingLevel, Scale } from '../types';
import { pct1, plural } from '../util';
import { THRESHOLDS as T, checkMaker, statusAtLeast, stuffingStatus } from './check';

export interface ContentMetrics {
  reading: ReadingLevel;
  words: number;
  /** Moving-average type–token ratio, 0–1. */
  mattr: number;
  topWord: string;
  /** Share of all words taken by the top content word, in percent. */
  topDensity: number;
  topWords: string[];
}

const check = checkMaker('content');

/** Range bar scale for a value that's better higher: poor, then warning, then good. */
const risingScale = (value: number, min: number, max: number, t: { good: number; warning: number }, unit: string): Scale => ({
  value, min, max, bands: [[min, t.warning, 'poor'], [t.warning, t.good, 'warning'], [t.good, max, 'good']], unit
});

function readabilityCheck(r: ReadingLevel): Check {
  return {
    ...check({
      id: 'readability',
      label: 'Readability',
      status: statusAtLeast(r.score, T.readability),
      value: `${r.score} (${r.level})`,
      detail: `Flesch Reading Ease on paragraph text (headings and tables excluded), based on sentence length and syllables per word. Higher is easier; 50+ suits a general web audience. US grade level ${r.grade}.`,
      fix: r.longSentences > 0
        ? `${plural(r.longSentences, 'sentence')} run${r.longSentences === 1 ? 's' : ''} over ${LONG_SENTENCE_WORDS} words, and the average is ${r.avgSentenceLength} words. Splitting the longest sentences is the quickest way to make the text easier to read.`
        : `Words average ${r.syllablesPerWord} syllables. Plainer alternatives to long words would make the text easier to read.`,
      weight: 3
    }),
    scale: risingScale(r.score, 0, 100, T.readability, '')
  };
}

function depthCheck(words: number): Check {
  return {
    ...check({
      id: 'depth',
      label: 'Depth',
      status: statusAtLeast(words, T.depth),
      value: plural(words, 'word'),
      detail: 'Words in the main content. There’s no ideal length, but very short pages can struggle to cover a topic fully.',
      fix: `The main content is ${plural(words, 'word')}. If searchers need more detail on this topic, consider expanding it; if the page already answers the question, it can stay short.`,
      weight: 2
    }),
    scale: risingScale(words, 0, 1500, T.depth, ' words')
  };
}

function varietyCheck(mattr: number, topWords: string[]): Check {
  const variety = Math.round(mattr * 100);
  return {
    ...check({
      id: 'repetition',
      label: 'Word variety',
      status: statusAtLeast(mattr, T.repetition),
      value: `${variety}%`,
      detail: 'Share of distinct words in each 50-word stretch of content words, averaged (a moving-average type–token ratio). Unlike a simple unique-words ratio, it doesn’t fall as text gets longer. About 95% of published prose scores 80% or more.',
      fix: `Wording is repetitive: ${variety}% distinct words per 50-word stretch, where most published prose scores 80% or more. The most repeated words are ${topWords.slice(0, 3).map((w) => `“${w}”`).join(', ')}; vary them where it reads naturally.`,
      weight: 2
    }),
    scale: risingScale(variety, 50, 100, { good: T.repetition.good * 100, warning: T.repetition.warning * 100 }, '%')
  };
}

function stuffingCheck(topWord: string, density: number): Check {
  const base = {
    id: 'stuffing',
    label: 'Keyword repetition',
    detail: 'Share of all words taken by the most frequent content word. Keyword density isn’t a ranking factor; this only flags unusually heavy repetition. In a sample of 500 published texts, 99% stayed under 4%.'
  };
  if (!topWord) return check({ ...base, status: 'na', value: '—' });
  const { warning, poor } = T.stuffing;
  return {
    ...check({
      ...base,
      status: stuffingStatus(density),
      value: `“${topWord}” ${pct1(density)}`,
      fix: `“${topWord}” makes up ${pct1(density)} of all words, which is unusually high and can read as keyword stuffing. Replace some uses with synonyms or pronouns where it reads naturally.`,
      weight: 2
    }),
    scale: { value: Math.round(density * 10) / 10, min: 0, max: 10, bands: [[0, warning, 'good'], [warning, poor, 'warning'], [poor, 10, 'poor']], unit: '%' }
  };
}

export function contentChecks(m: ContentMetrics): Check[] {
  return [readabilityCheck(m.reading), depthCheck(m.words), varietyCheck(m.mattr, m.topWords), stuffingCheck(m.topWord, m.topDensity)];
}
