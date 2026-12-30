/** CSV export of every term list, plus competitor gaps when there's a comparison. */
import { PLACEMENT_COLUMNS, type Comparison, type Entity, type PlacementId, type Results, type Term, type TermSet } from '../../core';
import { placeNames } from '../labels';

/** Quote a cell; a leading = + - @ is escaped so spreadsheets don't run it as a formula. */
export function csvCell(value: unknown): string {
  const str = String(value);
  return `"${(/^[=+\-@]/.test(str) ? `'${str}` : str).replace(/"/g, '""')}"`;
}

const num = (v: number | null | undefined, digits: number) => (typeof v === 'number' ? v.toFixed(digits) : '');

const placesCell = (places?: readonly PlacementId[]) => csvCell(placeNames(places).join('; '));

const HEADER = 'Category,Keyword,Frequency,Density,TF-IDF,Intent signal,Appears in,First use (%)';

function termRow(category: string, t: Term): string {
  return [category, csvCell(t.word), t.freq, num(t.density, 4), num(t.tfidf, 6), t.intent || '', placesCell(t.places), t.spread?.first ?? ''].join(',');
}

type ViewColumn = [label: string, value: (t: Term) => unknown];

const wordColumn = (label: string): ViewColumn => [label, (t) => csvCell(t.word)];
const usesColumn = (label: string): ViewColumn => [label, (t) => t.freq];
const DENSITY: ViewColumn = ['Density (%)', (t) => num(t.density, 4)];
const PLACES: ViewColumn = ['Appears in', (t) => placesCell(t.places)];
const FIRST_USE: ViewColumn = ['First use (%)', (t) => t.spread?.first ?? ''];

/** The columns of one term set's table, for exporting it as shown. */
const VIEW_COLUMNS: Record<TermSet, ViewColumn[]> = {
  frequency: [wordColumn('Term'), usesColumn('Count'), DENSITY, ['TF-IDF', (t) => num(t.tfidf, 6)], PLACES, FIRST_USE],
  phrase: [wordColumn('Phrase'), usesColumn('Count'), DENSITY, PLACES, FIRST_USE],
  related: [wordColumn('Term'), usesColumn('Near keywords'), ['Total uses', (t) => t.total ?? ''], ['Association (x)', (t) => t.lift ?? ''], FIRST_USE],
  entities: [wordColumn('Name'), ['Type (guess)', (t) => (t as Entity).type], usesColumn('Mentions'), FIRST_USE]
};

/** One term set's rows, in the order given, with that set's columns. */
export function termsViewCsv(set: TermSet, terms: Term[]): string {
  const cols = VIEW_COLUMNS[set];
  const rows = [cols.map(([label]) => label).join(','), ...terms.map((t) => cols.map(([, value]) => value(t)).join(','))];
  return `\uFEFF${rows.join('\n')}\n`;
}

export function toCsv(r: Results, cmp: Comparison | null): string {
  const rows = [HEADER];
  for (const k of r.secondary) {
    const places = PLACEMENT_COLUMNS.filter((c) => k.placements[c.id] === 'exact' || k.placements[c.id] === 'variant').map((c) => c.id);
    rows.push(['Secondary keyword', csvCell(k.term), k.uses, num(k.density, 4), '', '', placesCell(places), ''].join(','));
  }
  for (const t of r.highFrequencyKeywords) rows.push(termRow('High-Frequency', t));
  for (const t of r.keyPhrases) rows.push(termRow('Key Phrase', t));
  for (const t of r.relatedTerms) rows.push(termRow('Related', t));
  for (const e of r.entities) rows.push(termRow(`Entity (${e.type})`, e));
  for (const g of cmp?.gaps ?? []) {
    const note = `used by ${g.competitors.length} of ${cmp?.competitorCount}; ${g.theirRate} per 1,000 words`;
    rows.push(`Competitor gap (${g.status}),${csvCell(g.term)},${g.yours},,,,${csvCell(note)},`);
  }
  // A byte-order mark so Excel reads the file as UTF-8
  return `\uFEFF${rows.join('\n')}\n`;
}
