/** CSV export of every term list, plus competitor gaps when there's a comparison. */
import { PLACEMENT_COLUMNS, type Comparison, type Entity, type Results, type Term, type TermSet } from '../../core';
import { PLACE_LABELS } from '../labels';

/** Quote a cell; a leading = + - @ is escaped so spreadsheets don't run it as a formula. */
export function csvCell(value: unknown): string {
  const str = String(value);
  return `"${(/^[=+\-@]/.test(str) ? `'${str}` : str).replace(/"/g, '""')}"`;
}

const num = (v: number | null | undefined, digits: number) => (typeof v === 'number' ? v.toFixed(digits) : '');

const HEADER = 'Category,Keyword,Frequency,Density,TF-IDF,Intent signal,Appears in,First use (%)';

function termRow(category: string, t: Term): string {
  const places = (t.places || []).map((p) => PLACE_LABELS[p]).join('; ');
  return [category, csvCell(t.word), t.freq, num(t.density, 4), num(t.tfidf, 6), t.intent || '', csvCell(places), t.spread ? t.spread.first : ''].join(',');
}

/** The columns of one term set's table, for exporting it as shown. */
const VIEW_COLUMNS: Record<TermSet, [string, (t: Term) => unknown][]> = {
  frequency: [
    ['Term', (t) => csvCell(t.word)],
    ['Count', (t) => t.freq],
    ['Density (%)', (t) => num(t.density, 4)],
    ['TF-IDF', (t) => num(t.tfidf, 6)],
    ['Appears in', (t) => csvCell((t.places || []).map((p) => PLACE_LABELS[p]).join('; '))],
    ['First use (%)', (t) => t.spread?.first ?? '']
  ],
  phrase: [
    ['Phrase', (t) => csvCell(t.word)],
    ['Count', (t) => t.freq],
    ['Density (%)', (t) => num(t.density, 4)],
    ['Appears in', (t) => csvCell((t.places || []).map((p) => PLACE_LABELS[p]).join('; '))],
    ['First use (%)', (t) => t.spread?.first ?? '']
  ],
  related: [
    ['Term', (t) => csvCell(t.word)],
    ['Near keywords', (t) => t.freq],
    ['Total uses', (t) => t.total ?? ''],
    ['Association (x)', (t) => t.lift ?? ''],
    ['First use (%)', (t) => t.spread?.first ?? '']
  ],
  entities: [
    ['Name', (t) => csvCell(t.word)],
    ['Type (guess)', (t) => (t as Entity).type],
    ['Mentions', (t) => t.freq],
    ['First use (%)', (t) => t.spread?.first ?? '']
  ]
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
    const places = PLACEMENT_COLUMNS.filter((c) => k.placements[c.id] === 'exact' || k.placements[c.id] === 'variant').map((c) => PLACE_LABELS[c.id]);
    rows.push(['Secondary keyword', csvCell(k.term), k.uses, num(k.density, 4), '', '', csvCell(places.join('; ')), ''].join(','));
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
