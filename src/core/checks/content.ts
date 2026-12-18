/** Content checks: readability, depth, word variety and keyword repetition. */
import { LONG_SENTENCE_WORDS } from '../text/readability';
import type { Check, ReadingLevel, Scale } from '../types';
import { pct1, plural } from '../util';
import { THRESHOLDS as T, checkMaker, stuffingStatus } from './check';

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

export function contentChecks(m: ContentMetrics): Check[] {
  const r = m.reading;
  const variety = Math.round(m.mattr * 100);
  const out: Check[] = [];

  out.push(check({
    id: 'readability',
    label: 'Readability',
    status: r.score >= T.readability.good ? 'good' : r.score >= T.readability.warning ? 'warning' : 'poor',
    value: `${r.score} (${r.level})`,
    detail: `Flesch Reading Ease on paragraph text (headings and tables excluded), based on sentence length and syllables per word. Higher is easier; 50+ suits a general web audience. US grade level ${r.grade}.`,
    fix: r.longSentences > 0
      ? `${plural(r.longSentences, 'sentence')} run${r.longSentences === 1 ? 's' : ''} over ${LONG_SENTENCE_WORDS} words, and the average is ${r.avgSentenceLength} words. Splitting the longest sentences is the quickest way to make the text easier to read.`
      : `Words average ${r.syllablesPerWord} syllables. Plainer alternatives to long words would make the text easier to read.`,
    weight: 3
  }));

  out.push(check({
    id: 'depth',
    label: 'Depth',
    status: m.words >= T.depth.good ? 'good' : m.words >= T.depth.warning ? 'warning' : 'poor',
    value: plural(m.words, 'word'),
    detail: 'Words in the main content. There’s no ideal length, but very short pages can struggle to cover a topic fully.',
    fix: `The main content is ${plural(m.words, 'word')}. If searchers need more detail on this topic, consider expanding it; if the page already answers the question, it can stay short.`,
    weight: 2
  }));

  out.push(check({
    id: 'repetition',
    label: 'Word variety',
    status: m.mattr >= T.repetition.good ? 'good' : m.mattr >= T.repetition.warning ? 'warning' : 'poor',
    value: `${variety}%`,
    detail: 'Share of distinct words in each 50-word stretch of content words, averaged (a moving-average type–token ratio). Unlike a simple unique-words ratio, it doesn’t fall as text gets longer. About 95% of published prose scores 80% or more.',
    fix: `Wording is repetitive: ${variety}% distinct words per 50-word stretch, where most published prose scores 80% or more. The most repeated words are ${m.topWords.slice(0, 3).map((w) => `“${w}”`).join(', ')}; vary them where it reads naturally.`,
    weight: 2
  }));

  out.push(check({
    id: 'stuffing',
    label: 'Keyword repetition',
    status: m.topWord ? stuffingStatus(m.topDensity) : 'na',
    value: m.topWord ? `“${m.topWord}” ${pct1(m.topDensity)}` : '—',
    detail: 'Share of all words taken by the most frequent content word. Keyword density isn’t a ranking factor; this only flags unusually heavy repetition. In a sample of 500 published texts, 99% stayed under 4%.',
    fix: `“${m.topWord}” makes up ${pct1(m.topDensity)} of all words, which is unusually high and can read as keyword stuffing. Replace some uses with synonyms or pronouns where it reads naturally.`,
    weight: 2
  }));

  // Scales for range bars: where the value sits relative to the poor / warning / good bands
  const scales: Record<string, Scale> = {
    readability: { value: r.score, min: 0, max: 100, bands: [[0, T.readability.warning, 'poor'], [T.readability.warning, T.readability.good, 'warning'], [T.readability.good, 100, 'good']], unit: '' },
    depth: { value: m.words, min: 0, max: 1500, bands: [[0, T.depth.warning, 'poor'], [T.depth.warning, T.depth.good, 'warning'], [T.depth.good, 1500, 'good']], unit: ' words' },
    repetition: { value: variety, min: 50, max: 100, bands: [[50, T.repetition.warning * 100, 'poor'], [T.repetition.warning * 100, T.repetition.good * 100, 'warning'], [T.repetition.good * 100, 100, 'good']], unit: '%' },
    stuffing: { value: Math.round(m.topDensity * 10) / 10, min: 0, max: 10, bands: [[0, T.stuffing.warning, 'good'], [T.stuffing.warning, T.stuffing.poor, 'warning'], [T.stuffing.poor, 10, 'poor']], unit: '%' }
  };
  for (const c of out) if (scales[c.id] && c.status !== 'na') c.scale = scales[c.id];
  return out;
}
