// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { engine, fixture, stable, urlSource } from '../helpers/engine';

const ARTICLE_URL = 'https://garden.example.org/guides/home-composting';
const PRODUCT_URL = 'https://shop.example.org/compost-bins/terracycle-330';

const productHttp = {
  ok: true,
  requestedUrl: 'http://shop.example.org/terracycle',
  finalUrl: PRODUCT_URL,
  status: 200,
  statusText: 'OK',
  redirects: [
    { url: 'http://shop.example.org/terracycle', status: 301 },
    { url: 'https://shop.example.org/terracycle', status: 302 },
  ],
  headers: {
    'content-type': 'text/html; charset=utf-8',
    'x-robots-tag': 'nofollow',
    link: '<https://shop.example.org/terracycle>; rel="canonical"',
  },
  timing: { ttfbMs: 1820, totalMs: 2100 },
  bytes: 48_000,
  transferBytes: 48_000,
  truncated: false,
};

const articleHttp = {
  ok: true,
  requestedUrl: 'http://garden.example.org/guides/home-composting',
  finalUrl: 'http://garden.example.org/guides/home-composting',
  status: 203,
  statusText: 'Non-Authoritative Information',
  redirects: [{ url: 'http://garden.example.org/guides/home-composting/', status: 307 }],
  headers: { 'content-encoding': 'br' },
  timing: { ttfbMs: 420, totalMs: 500 },
  bytes: 12_000,
  transferBytes: 4_000,
  truncated: true,
};

describe('extractFromHTML', () => {
  it('extracts blocks and page data from an article', () => {
    const { title, blocks, page, text } = engine.extractFromHTML(fixture('article.html'), { url: ARTICLE_URL });
    expect(text).toBe(blocks.map((b: { text: string }) => b.text).join('\n'));
    expect({ title, blocks, page }).toMatchSnapshot();
  });

  it('extracts a product page with duplicate tags', () => {
    const { title, blocks, page } = engine.extractFromHTML(fixture('product.html'), { url: PRODUCT_URL });
    expect({ title, blocks, page }).toMatchSnapshot();
  });

  it('infers headAvailable when no flag is given', () => {
    expect(engine.extractFromHTML('<h1>Hi</h1><p>Body text</p>').page.headAvailable).toBe(false);
    expect(engine.extractFromHTML('<title>T</title><p>Body text</p>').page.headAvailable).toBe(true);
  });
});

describe('sourceFromText', () => {
  it('treats plain text as blocks with guessed headings and lists', () => {
    expect(engine.sourceFromText(fixture('plain.txt'))).toMatchSnapshot();
  });

  it('routes pasted HTML through the extractor', () => {
    const source = engine.sourceFromText(fixture('article.html'));
    expect(source.label).toBe('Pasted HTML');
    expect(source.page?.headAvailable).toBe(true);
  });
});

describe('analyse', () => {
  it('article with target keyword and default options', () => {
    const source = urlSource(fixture('article.html'), ARTICLE_URL);
    expect(stable(engine.analyse(source, { target: 'compost bin' }))).toMatchSnapshot();
  });

  it('article with stemming, phrases and stop words kept', () => {
    const source = urlSource(fixture('article.html'), ARTICLE_URL);
    const opts = { target: 'composting', stemWords: true, minPhraseWords: 2, removeStopwords: false, maxKeywords: 30 };
    expect(stable(engine.analyse(source, opts))).toMatchSnapshot();
  });

  it('article with three-word phrases and HTTP details', () => {
    const source = urlSource(fixture('article.html'), ARTICLE_URL, articleHttp);
    expect(stable(engine.analyse(source, { minPhraseWords: 3, maxKeywords: 8 }))).toMatchSnapshot();
  });

  it('product page with HTTP details and a transactional target', () => {
    const source = urlSource(fixture('product.html'), PRODUCT_URL, productHttp);
    expect(stable(engine.analyse(source, { target: 'buy compost bin' }))).toMatchSnapshot();
  });

  it('plain text with a target keyword', () => {
    const source = engine.sourceFromText(fixture('plain.txt'));
    expect(stable(engine.analyse(source, { target: 'vegetable garden', stemWords: true }))).toMatchSnapshot();
  });

  it('pasted HTML', () => {
    const source = engine.sourceFromText(fixture('article.html'));
    expect(stable(engine.analyse(source, { target: 'greens and browns' }))).toMatchSnapshot();
  });

  it('normalises options', () => {
    expect(engine.normaliseOptions({ maxKeywords: '500', minPhraseWords: '0', target: '  a   b  ' })).toEqual({
      removeStopwords: true,
      stemWords: false,
      maxKeywords: 100,
      minWordLength: 2,
      minPhraseWords: 1,
      graphNodes: 30,
      target: 'a b',
      secondary: [],
    });
    expect(engine.normaliseOptions({ graphNodes: '200' }).graphNodes).toBe(60);
    expect(engine.normaliseOptions({ graphNodes: 3 }).graphNodes).toBe(10);
  });

  it('reads up to four distinct secondary keywords, leaving out the target', () => {
    const o = engine.normaliseOptions({ target: 'Compost', secondary: ' leaf mould, compost ; worm bins,Leaf  Mould,\nbokashi, hot heap, green waste' });
    expect(o.secondary).toEqual(['leaf mould', 'worm bins', 'bokashi', 'hot heap']);
    expect(engine.normaliseOptions({ secondary: ['a', '', 'b'] }).secondary).toEqual(['a', 'b']);
  });

  it('places and counts secondary keywords without scoring them', () => {
    const source = urlSource(fixture('article.html'), 'https://garden.example.org/guides/home-composting');
    const withTarget = engine.analyse(source, { target: 'home composting' });
    const r = engine.analyse(source, { target: 'home composting', secondary: 'compost bin, kitchen scraps, quantum physics' });
    expect(r.score).toEqual(withTarget.score);
    expect(r.secondary.map((k) => k.term)).toEqual(['compost bin', 'kitchen scraps', 'quantum physics']);
    const bin = r.secondary[0];
    expect(bin.uses).toBe(bin.exact + bin.variant);
    expect(bin.uses).toBeGreaterThan(0);
    expect(r.secondary[2]).toMatchObject({ uses: 0, density: 0 });
    const kinds = r.placement?.rows.map((row) => row.kind);
    expect(kinds?.slice(0, 4)).toEqual(['target', 'secondary', 'secondary', 'secondary']);
    expect(kinds?.filter((k) => k === 'keyword').length).toBeLessThanOrEqual(5);
  });

  it('shows placement for secondary keywords even without a target or page head', () => {
    const r = engine.analyse(engine.sourceFromText(fixture('plain.txt')), { secondary: 'compost' });
    expect(r.placement?.rows[0]).toMatchObject({ term: 'compost', kind: 'secondary' });
  });

  it('lists the longest prose sentences over the threshold, longest first', () => {
    // Sentences start with a capital, as the splitter expects
    const long = (n: number, word: string) => `${word[0].toUpperCase()}${word.slice(1)} ${Array.from({ length: n - 1 }, () => word).join(' ')}.`;
    const text = [long(30, 'alpha'), long(10, 'short'), long(40, 'beta'), long(26, 'gamma'), 'Filler sentence about gardens and compost heaps for the minimum length requirement here. '.repeat(4)].join(' ');
    const r = engine.analyse(engine.sourceFromText(text));
    expect(r.longSentences.map((s) => s.words)).toEqual([40, 30, 26]);
    expect(r.longSentences.every((s) => s.words > engine.LONG_SENTENCE_WORDS)).toBe(true);
    expect(r.longSentences[0].text.startsWith('Beta beta')).toBe(true);
  });

  it('graphs at most the chosen number of terms', () => {
    const source = urlSource(fixture('article.html'), ARTICLE_URL);
    const r = engine.analyse(source, { maxKeywords: 40, graphNodes: 12 });
    expect(r.highFrequencyKeywords.length).toBeGreaterThan(12);
    expect(r.graphs.frequency.nodes).toBe(12);
    expect(r.graphs.frequency.clusters).toHaveLength(12);
    for (const e of r.graphs.frequency.edges) expect(Math.max(e.a, e.b)).toBeLessThan(12);
  });

  it('rejects text that is too short', () => {
    expect(() => engine.analyse(engine.sourceFromText('Too short.'), {})).toThrow(/Not enough text/);
  });
});

describe('markTerm', () => {
  it('marks a term the same way the concordance does, with stems and other names', () => {
    const text = 'Composting at home: compost heaps and a Compost bin.';
    const ranges = (marks: [number, number][]) => marks.map(([a, b]) => text.slice(a, b));
    expect(ranges(engine.markTerm(text, 'compost'))).toEqual(['compost', 'Compost']);
    expect(ranges(engine.markTerm(text, 'compost', { stem: true }))).toEqual(['Composting', 'compost', 'Compost']);
    expect(ranges(engine.markTerm(text, 'garden', { also: ['heaps'] }))).toEqual(['heaps']);
    expect(engine.markTerm(text, '')).toEqual([]);
  });
});

describe('concordance', () => {
  const source = urlSource(fixture('article.html'), ARTICLE_URL);

  it('finds stemmed uses with highlight ranges', () => {
    expect(engine.concordance(source, 'compost bin', { stem: true })).toMatchSnapshot();
  });

  it('limits results and counts all uses', () => {
    const res = engine.concordance(source, 'grass clippings', { limit: 2 });
    expect(res.items).toHaveLength(2);
    expect(res).toMatchSnapshot();
  });

  it('includes alternative forms such as surnames', () => {
    expect(engine.concordance(source, 'Elaine Ingham', { also: ['ingham'] })).toMatchSnapshot();
  });
});

describe('compareSources', () => {
  it('finds gaps, entity gaps, strengths and distinctive terms', () => {
    const main = urlSource(fixture('article.html'), ARTICLE_URL);
    const mainResults = engine.analyse(main, {});
    const competitors = [
      ['competitor-a.html', 'https://a.example.com/composting-for-beginners'],
      ['competitor-b.html', 'https://b.example.com/ways-to-compost'],
    ].map(([file, url], i) => {
      const source = urlSource(fixture(file), url);
      return { url, label: `Competitor ${i + 1}`, source, results: engine.analyse(source, {}) };
    });
    expect(engine.compareSources({ source: main, results: mainResults }, competitors)).toMatchSnapshot();
  });
});

describe('extractFromHTML', () => {
  it('copes with an image file name that isn’t valid percent-encoding', () => {
    const { page } = engine.extractFromHTML('<title>Sale</title><img src="/100%.jpg"><img src="/a%20b.jpg">', { url: ARTICLE_URL });
    expect(page.images.missingExamples).toEqual(['100%.jpg', 'a b.jpg']);
  });
});
