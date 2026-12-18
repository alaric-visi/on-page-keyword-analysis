/** A Markdown report of the analysis, for pasting into documents and tickets. */
import type { CheckGroup, Comparison, Results } from '../../core';
import { capitalise, fmt, hostOf } from '../../shared/format';
import { GROUP_LABELS, MATCH_TEXT, PLACE_LABELS, STATUS_TEXT } from '../labels';

/** Escape a table cell. */
const cell = (s: unknown) => String(s).replace(/\|/g, '\\|').replace(/\n/g, ' ');
const tableHead = (labels: string[]) => `| ${labels.join(' | ')} |\n|${labels.map(() => '---').join('|')}|\n`;
const tableRow = (cells: unknown[]) => `| ${cells.join(' | ')} |\n`;

const GROUPS: CheckGroup[] = ['content', 'onPage', 'target'];

function overview(r: Results): string {
  const groups = GROUPS.flatMap((g) => {
    const score = r.score.groups[g]?.score;
    return typeof score === 'number' ? [`${GROUP_LABELS[g]} ${score}`] : [];
  });
  const pi = r.pageIntent;
  const lines = [
    `- **Source:** ${r.url}${r.via ? ` (fetched via ${r.via})` : ''}`,
    r.title ? `- **Page title:** ${r.title}` : '',
    `- **Analysed:** ${new Date(r.timestamp).toLocaleString('en-GB')}`,
    `- **Page score:** ${r.score.overall}/100 (${groups.join(', ')})`,
    `- **Page intent:** ${capitalise(pi.intent)}${pi.evidence.length ? `, based on ${pi.evidence.join('; ')}` : ''}`,
    `- **Words:** ${fmt(r.stats.wordsProcessed)} (about ${Math.max(1, Math.round(r.stats.readingMinutes))} min to read)`,
    `- **Readability:** ${r.stats.readingLevel} (Flesch ${r.stats.readingScore}, grade ${r.stats.gradeLevel})`
  ];
  return `# Keyword Analysis Report\n\n${lines.filter(Boolean).join('\n')}\n\n`;
}

function fixes(r: Results): string {
  const recs = r.score.recommendations;
  if (!recs.length) return '## What to fix first\nNo issues found.\n';
  return `## What to fix first\n${recs.map((rec, i) => `${i + 1}. **${GROUP_LABELS[rec.group]}:** ${rec.text}`).join('\n')}\n`;
}

function onPage(r: Results): string {
  const group = r.score.groups.onPage;
  if (!group) return '';
  return `\n## On-page checks\n${tableHead(['Check', 'Result', 'Value'])}${group.checks.map((c) => tableRow([cell(c.label), STATUS_TEXT[c.status], cell(c.value)])).join('')}`;
}

function placement(r: Results): string {
  let md = '';
  if (r.placement) {
    const cols = r.placement.columns;
    md += `\n## Keyword placement\n${tableHead(['Term', ...cols.map((c) => c.label)])}`;
    for (const row of r.placement.rows) {
      md += tableRow([`${cell(row.term)}${row.kind === 'keyword' ? '' : ` (${row.kind})`}`, ...cols.map((c) => MATCH_TEXT[row.cells[c.id]])]);
    }
  }
  if (r.target) md += `\nTarget keyword “${r.target.term}”: ${r.target.uses} uses in the content (${r.target.density.toFixed(1)}% of words).\n`;
  if (r.secondary.length) {
    md += `\nSecondary keywords (not scored): ${r.secondary.map((k) => `“${k.term}” ${k.uses} uses (${k.density.toFixed(1)}%)`).join('; ')}.\n`;
  }
  return md;
}

function keywords(r: Results): string {
  let md = `\n## Top keywords\n${tableHead(['Keyword', 'Count', 'Density', 'Appears in'])}`;
  for (const k of r.highFrequencyKeywords.slice(0, 15)) {
    md += tableRow([cell(k.word), k.freq, `${(k.density ?? 0).toFixed(2)}%`, (k.places || []).map((p) => PLACE_LABELS[p]).join(', ') || '—']);
  }
  md += '\n## Key phrases\n';
  md += r.keyPhrases.length
    ? tableHead(['Phrase', 'Count']) + r.keyPhrases.slice(0, 10).map((k) => tableRow([cell(k.word), k.freq])).join('')
    : 'No phrase appears more than once.\n';
  return md;
}

/** The keyword graph's topic clusters, each with its terms. */
function topics(r: Results): string {
  const g = r.graphs.frequency;
  if (!g.topics.length) return '';
  const lines = g.topics.map((t, i) => {
    const words = t.members.map((m) => r.highFrequencyKeywords[m]?.word).filter(Boolean);
    return `${i + 1}. **${t.name}**: ${words.join(', ')}`;
  });
  return `\n## Topics\nKeywords that often share sentences, grouped into topics:\n${lines.join('\n')}\n`;
}

function comparison(cmp: Comparison | null): string {
  if (!cmp) return '';
  let md = `\n## Competitor comparison\n${tableHead(['Page', 'Words', 'Score', 'Readability', 'Intent'])}`;
  cmp.pages.forEach((p, i) => {
    md += tableRow([cell(i === 0 ? p.label : `${p.label} (${hostOf(p.url)})`), p.words, p.score, p.readability, p.intent]);
  });
  if (cmp.gaps.length) {
    md += '\nTopics most competitors cover that your page doesn’t:\n';
    md += cmp.gaps.map((g) => `- **${g.term}**: ${g.status}, used by ${g.competitors.length} of ${cmp.competitorCount} (${g.theirRate} per 1,000 words)\n`).join('');
  }
  if (cmp.entityGaps.length) md += `\nNames competitors mention that you don’t: ${cmp.entityGaps.map((e) => e.name).join(', ')}\n`;
  return md;
}

function entitiesAndRelated(r: Results): string {
  let md = '';
  if (r.entities.length) {
    md += `\n## Entities\n${r.entities.slice(0, 20).map((e) => `${e.word} (${e.type.toLowerCase()}, ${e.freq})`).join(', ')}\n`;
  }
  md += '\n## Related terms\n';
  md += r.relatedTerms.length ? `${r.relatedTerms.slice(0, 15).map((k) => `\`${k.word}\` (${k.freq}, ${k.lift}×)`).join(', ')}\n` : 'None stood out.\n';
  return md;
}

export function toMarkdown(r: Results, cmp: Comparison | null): string {
  return overview(r) + fixes(r) + onPage(r) + placement(r) + keywords(r) + topics(r) + comparison(cmp) + entitiesAndRelated(r);
}
