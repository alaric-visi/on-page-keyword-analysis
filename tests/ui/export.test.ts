// @vitest-environment jsdom
import { beforeAll, describe, expect, it } from 'vitest';
import type { Comparison, Results } from '../../src/core';
import { csvCell, termsViewCsv, toCsv } from '../../src/ui/export/csv';
import { SCHEMA_VERSION, toJson } from '../../src/ui/export/json';
import { toMarkdown } from '../../src/ui/export/markdown';
import { engine, fixture, urlSource } from '../helpers/engine';

const OPTIONS = { target: 'home composting' };
let results: Results;
let comparison: Comparison;

beforeAll(() => {
  const source = urlSource(fixture('article.html'), 'https://garden.example.org/guides/home-composting');
  results = { ...engine.analyse(source, OPTIONS), timestamp: '2026-01-02T03:04:05.000Z' };
  const competitors = ['competitor-a.html', 'competitor-b.html'].map((name, i) => {
    const s = urlSource(fixture(name), `https://rival${i + 1}.example.com/compost`);
    return { source: s, results: engine.analyse(s, { ...OPTIONS, target: '' }) };
  });
  const cmp = engine.compareSources({ source, results }, competitors);
  if (!cmp) throw new Error('expected a comparison');
  cmp.pages.slice(1).forEach((p, i) => Object.assign(p, { label: `Competitor ${i + 1}` }));
  comparison = cmp;
});

describe('csvCell', () => {
  it('quotes values and doubles quotes', () => {
    expect(csvCell('say "hi", ok')).toBe('"say ""hi"", ok"');
  });

  it('defuses spreadsheet formulas', () => {
    expect(csvCell('=SUM(A1:A9)')).toBe(`"'=SUM(A1:A9)"`);
    expect(csvCell('+1')).toBe(`"'+1"`);
    expect(csvCell('-x')).toBe(`"'-x"`);
    expect(csvCell('@cmd')).toBe(`"'@cmd"`);
  });
});

describe('toCsv', () => {
  it('has a byte-order mark, a header and one row per term and gap', () => {
    const csv = toCsv(results, comparison);
    expect(csv.startsWith('\uFEFFCategory,Keyword,')).toBe(true);
    const rows = csv.trim().split('\n');
    const terms = results.highFrequencyKeywords.length + results.keyPhrases.length + results.relatedTerms.length + results.entities.length;
    expect(rows).toHaveLength(1 + terms + comparison.gaps.length);
    expect(rows.filter((r) => r.startsWith('Competitor gap'))).toHaveLength(comparison.gaps.length);
  });

  it('leaves gaps out without a comparison', () => {
    expect(toCsv(results, null)).not.toContain('Competitor gap');
  });

  it('matches the recorded export', () => {
    expect(toCsv(results, comparison)).toMatchSnapshot();
  });
});

describe('termsViewCsv', () => {
  it('writes one term set’s rows in the order given, with its own columns', () => {
    const rows = results.highFrequencyKeywords.slice(0, 3).reverse();
    const lines = termsViewCsv('frequency', rows).replace(/^\uFEFF/, '').trim().split('\n');
    expect(lines[0]).toBe('Term,Count,Density (%),TF-IDF,Appears in,First use (%)');
    expect(lines.slice(1).map((l) => l.split(',')[0])).toEqual(rows.map((t) => `"${t.word}"`));
    expect(termsViewCsv('entities', results.entities.slice(0, 1)).split('\n')[0]).toBe('\uFEFFName,Type (guess),Mentions,First use (%)');
    expect(termsViewCsv('related', []).trimEnd()).toBe('\uFEFFTerm,Near keywords,Total uses,Association (x),First use (%)');
  });
});

describe('secondary keywords in exports', () => {
  it('adds them to the CSV and the Markdown placement section', () => {
    const source = urlSource(fixture('article.html'), 'https://garden.example.org/guides/home-composting');
    const r = engine.analyse(source, { ...OPTIONS, secondary: 'compost bin' });
    const csv = toCsv(r, null).split('\n');
    expect(csv[1]).toMatch(/^Secondary keyword,"compost bin",\d+,/);
    const md = toMarkdown(r, null);
    expect(md).toContain('| compost bin (secondary) |');
    expect(md).toMatch(/Secondary keywords \(not scored\): “compost bin” \d+ uses/);
  });
});

describe('toMarkdown', () => {
  it('includes every section, with the comparison when there is one', () => {
    const md = toMarkdown(results, comparison);
    for (const heading of ['# Keyword Analysis Report', '## What to fix first', '## On-page checks', '## Keyword placement', '## Top keywords', '## Key phrases', '## Topics', '## Competitor comparison', '## Related terms']) {
      expect(md).toContain(heading);
    }
    expect(toMarkdown(results, null)).not.toContain('## Competitor comparison');
  });

  it('escapes pipes in table cells', () => {
    const piped = { ...results, highFrequencyKeywords: [{ ...results.highFrequencyKeywords[0], word: 'a|b' }] };
    expect(toMarkdown(piped, null)).toContain('| a\\|b |');
  });

  it('matches the recorded report', () => {
    // The date is shown in the machine's time zone
    expect(toMarkdown(results, comparison).replace(/(\*\*Analysed:\*\*) .*/, '$1 <date>')).toMatchSnapshot();
  });
});

describe('toJson', () => {
  it('adds the comparison and the competitors used', () => {
    const competitors = [
      { url: 'https://rival1.example.com/compost', label: 'Competitor 1', error: 'timed out' },
      { url: 'https://rival2.example.com/compost', label: 'Competitor 2', source: urlSource('<p>x</p>', 'https://rival2.example.com/compost') },
    ];
    const parsed = JSON.parse(toJson(results, comparison, competitors));
    expect(parsed.score.overall).toBe(results.score.overall);
    expect(parsed.comparison.gaps).toHaveLength(comparison.gaps.length);
    expect(parsed.comparison.competitors).toEqual([
      { label: 'Competitor 1', url: 'https://rival1.example.com/compost', error: 'timed out' },
      { label: 'Competitor 2', url: 'https://rival2.example.com/compost', error: null },
    ]);
  });

  it('is the plain results without a comparison, with a schema version first', () => {
    const json = toJson(results, null, []);
    const { schemaVersion, ...rest } = JSON.parse(json);
    expect(schemaVersion).toBe(SCHEMA_VERSION);
    expect(Object.keys(JSON.parse(json))[0]).toBe('schemaVersion');
    expect(rest).toEqual(JSON.parse(JSON.stringify(results)));
  });
});
