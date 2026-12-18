import { describe, expect, it } from 'vitest';
import { engine } from '../helpers/engine';

const VOCAB = [
  'consign', 'consigned', 'consigning', 'consignment', 'consist', 'consisted', 'consistency',
  'knack', 'knackeries', 'generously', 'running', 'happiness', 'organization', 'generalization',
  'universities', 'communication', 'skies', 'dying', 'lying', 'agreed', 'feed', 'hopping',
  'hoping', 'caresses', 'ponies', 'cats', 'relational', 'conditional', 'rational', 'valenci',
  'hesitanci', 'digitizer', 'conformabli', 'radicalli', 'differentli', 'vileli', 'analogousli',
  'vietnamization', 'predication', 'operator', 'feudalism', 'decisiveness', 'hopefulness',
  'callousness', 'formaliti', 'sensitiviti', 'sensibiliti', 'triplicate', 'formative',
  'formalize', 'electriciti', 'electrical', 'hopeful', 'goodness', 'revival', 'allowance',
  'inference', 'airliner', 'gyroscopic', 'adjustable', 'defensible', 'irritant', 'replacement',
  'adjustment', 'dependent', 'adoption', 'homologou', 'communism', 'activate', 'angulariti',
  'homologous', 'effective', 'bowdlerize', 'probate', 'rate', 'cease', 'controll', 'roll',
  "dog's", "dogs'", 'news', 'atlas', 'gently', 'early', 'only', 'proceed', 'exceed', 'succeed',
  'inning', 'outing', 'canning', 'herring', 'earring', 'evening', 'yelling', 'sky', 'by',
  'composting', 'compost', 'composted', 'gardeners', 'clippings', 'nitrogen', 'microbes',
];

describe('porter2', () => {
  it('stems a vocabulary consistently', () => {
    expect(Object.fromEntries(VOCAB.map((w) => [w, engine.porter2(w)]))).toMatchSnapshot();
  });
});

describe('wordsOf', () => {
  it('normalises apostrophes, hyphens and possessives', () => {
    // "it's" loses its 's like a possessive: long-standing behaviour, kept as is.
    expect(engine.wordsOf('The gardener’s compost-heap isn’t “hot” — it’s 30°C.')).toEqual([
      'the', 'gardener', 'compost-heap', "isn't", 'hot', 'it', '30', 'c',
    ]);
  });

  it('drops soft hyphens and keeps non-Latin letters', () => {
    expect(engine.wordsOf('com\u00ADpost café naïve Straße 東京')).toEqual(['compost', 'café', 'naïve', 'straße', '東京']);
  });
});

describe('splitSentences', () => {
  it('does not split after abbreviations, initials or dotted acronyms', () => {
    expect(engine.splitSentences('Dr. Smith met J. R. Tolkien in the U.S. Army. They talked e.g. about Mr. Jones. Done!')).toEqual([
      'Dr. Smith met J. R. Tolkien in the U.S. Army.',
      'They talked e.g. about Mr. Jones.',
      'Done!',
    ]);
  });

  it('splits on question marks, ellipses and closing quotes', () => {
    expect(engine.splitSentences('Is it ready? “Yes.” Then wait… Another one.')).toEqual([
      'Is it ready?',
      '“Yes.”',
      'Then wait…',
      'Another one.',
    ]);
  });
});

describe('readability', () => {
  it('counts syllables', () => {
    const words = ['compost', 'the', 'decomposition', 'microbes', 'organic', 'mixed', 'tea', 'well-managed'];
    expect(Object.fromEntries(words.map((w) => [w, engine.countSyllables(w)]))).toMatchSnapshot();
  });

  it('computes a moving-average type–token ratio', () => {
    expect(engine.movingTTR([])).toBe(0);
    expect(engine.movingTTR(['a', 'b', 'a'], 50)).toBeCloseTo(2 / 3);
    const tokens = Array.from({ length: 120 }, (_, i) => `w${i % 40}`);
    expect(engine.movingTTR(tokens, 50)).toBeCloseTo(0.8);
  });
});

describe('classifySearchIntent', () => {
  it.each([
    ['buy compost bin', 'transactional'],
    ['best compost bin reviews', 'commercial'],
    ['how to make compost', 'informational'],
    ['garden centre login', 'navigational'],
    ['compost', 'informational'],
  ])('%s → %s', (keyword, intent) => {
    expect(engine.classifySearchIntent(keyword).intent).toBe(intent);
  });
});

describe('validateUrl', () => {
  it.each([
    ['https://example.com/page', true],
    ['http://example.com', true],
    ['example.com', false],
    ['ftp://example.com/file', false],
    ['https://user:pass@example.com/', false],
    ['http://localhost:3000/', false],
    ['http://printer.local/', false],
    ['http://intranet/', false],
    ['http://10.0.0.5/', false],
    ['http://192.168.1.1/', false],
    ['http://169.254.169.254/latest/meta-data', false],
    ['http://[::1]/', false],
    ['http://[fe80::1]/', false],
    ['http://8.8.8.8/', true],
  ])('%s → valid: %s', (url, valid) => {
    expect(engine.validateUrl(url).valid).toBe(valid);
  });

  it('returns the normalised URL', () => {
    expect(engine.validateUrl('  https://Example.com  ')).toEqual({ valid: true, url: 'https://example.com/' });
  });
});
