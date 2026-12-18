/** Showing results: the header metrics, the result cards, and the loading state. */
import type { Results } from '../core';
import { fmt } from '../shared/format';
import { byId } from './dom';
import { refreshContext, renderTerms, setGraphPaused } from './keywords';
import { revealResults } from './layout';
import { renderContent, renderOnPage, renderPlacement } from './render/checks';
import { renderComparison } from './render/compare';
import { renderExtracted } from './render/extracted';
import { renderSummary } from './render/summary';
import { updateSectionNav } from './sections';
import { state } from './state';

const RESULT_ACTIONS = ['btn-copy', 'btn-export', 'btn-print'];

function renderMetrics(r: Results): void {
  const words = `${fmt(r.stats.wordsProcessed)} words`;
  const terms = `${r.highFrequencyKeywords.length} terms`;
  byId('metric-score').textContent = `Score ${r.score.overall}/100`;
  byId('metric-words').textContent = words;
  byId('metric-terms').textContent = terms;
  byId('header-metrics').removeAttribute('data-empty');
  byId('results-meta-tag').textContent = `${words} · Score ${r.score.overall}`;
  byId('footer-status-name').textContent = 'Complete';
  byId('footer-words-stat').textContent = words;
  byId('footer-keywords-stat').textContent = terms;
}

export function renderResults(r: Results): void {
  byId('results-container').hidden = false;
  for (const id of RESULT_ACTIONS) byId<HTMLButtonElement>(id).disabled = false;
  const share = byId<HTMLButtonElement>('btn-share');
  share.disabled = state.source?.kind !== 'url';
  share.title = share.disabled ? 'Links can only re-run URL analyses' : 'Copy shareable link';

  renderMetrics(r);
  revealResults();
  renderSummary(r);
  renderComparison();
  renderContent(r);
  renderOnPage(r);
  renderPlacement(r);
  renderTerms();
  renderExtracted(r);
  refreshContext();
  updateSectionNav();
}

/** While a run is in flight the loader replaces the results; on failure or cancel the previous results come back. */
export function setBusy(busy: boolean): void {
  byId<HTMLButtonElement>('btn-analyze').disabled = busy;
  byId('loader-card').hidden = !busy;
  byId('empty-card').hidden = busy || !!state.results;
  byId('results-container').hidden = busy || !state.results;
  setGraphPaused(busy || !state.results);
}
