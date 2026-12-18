/** Running an analysis: fetch the page and competitors, analyse, compare, and show the results. */
import { analyse, compareSources, extractFromHTML, sourceFromText, validateUrl, type Results, type Source } from '../core';
import { fmt, hostOf, plural } from '../shared/format';
import { nextFrame } from './dom';
import { FETCHER_NAME, fetchPage, isAbort, abortError } from './fetch';
import { checkCompetitorUrls, checkPageUrl, form, readCompetitorUrls, readOptions, toParams, updateAddressBar } from './form';
import { previousRun, saveHistory } from './history';
import { clearTermFilter, closeContext } from './keywords';
import { renderResults, setBusy } from './results';
import { fetchedCompetitors, state, type Competitor } from './state';
import { scrollResultsToTop } from './sections';
import { mapPool } from '../shared/pool';
import { setRunState, setStep, showFetches, showToast, startSteps, type FetchItem, type Step } from './status';

function analyseSource(source: Source): Results {
  const t0 = performance.now();
  const results = analyse(source, readOptions());
  results.stats.extractionTime = (source.fetchTime || 0) + (performance.now() - t0) / 1000;
  return results;
}

/** Fetch a page and extract its content. `onFetched` runs between the two. */
async function fetchSource(entered: string, url: string, signal: AbortSignal, onFetched?: () => Promise<void>): Promise<Source> {
  const t0 = performance.now();
  const { html, http } = await fetchPage(url, signal);
  await onFetched?.();
  const pageUrl = http.finalUrl || url;
  const extracted = extractFromHTML(html, { url: pageUrl });
  return {
    kind: 'url',
    label: entered,
    url: pageUrl,
    requestedUrl: url,
    title: extracted.title,
    blocks: extracted.blocks,
    page: extracted.page,
    via: FETCHER_NAME,
    http,
    fetchTime: (performance.now() - t0) / 1000
  };
}

/** How many competitor pages are fetched at once. */
const COMPETITOR_CONCURRENCY = 3;

/** Fetch the competitors a few at a time, showing each one's progress. A page that fails doesn't stop the others. */
async function fetchCompetitors(urls: string[], signal: AbortSignal): Promise<Competitor[]> {
  const items: FetchItem[] = urls.map((url, i) => ({ label: `Competitor ${i + 1}`, url, state: 'waiting' }));
  const update = () => {
    const finished = items.filter((it) => it.state === 'done' || it.state === 'failed').length;
    setStep('competitors', `Fetching ${plural(urls.length, 'competitor page')}: ${finished} of ${urls.length} done…`);
    showFetches(items);
  };
  update();
  return mapPool(urls, COMPETITOR_CONCURRENCY, async (url, i): Promise<Competitor> => {
    const item = items[i];
    item.state = 'fetching';
    update();
    try {
      const source = await fetchSource(url, url, signal);
      item.state = 'done';
      return { url, label: item.label, source };
    } catch (err) {
      if (isAbort(err)) throw err;
      item.state = 'failed';
      item.error = (err instanceof Error ? err.message : String(err)).replace(/ Paste the article.*$/, '');
      return { url, label: item.label, error: item.error };
    } finally {
      if (!signal.aborted) update();
    }
  });
}

/** Analyse the competitors with the current options and compare them with the main page. */
function refreshComparison(): void {
  const ok = fetchedCompetitors();
  const { source, results } = state;
  if (!ok.length || !source || !results) {
    state.comparison = null;
    return;
  }
  const opts = { ...readOptions(), target: '' };
  const comparison = compareSources({ source, results }, ok.map((c) => ({ source: c.source, results: analyse(c.source, opts) })));
  // Label comparison rows as the competitors were entered
  comparison?.pages.slice(1).forEach((page, i) => Object.assign(page, { label: ok[i].label, url: ok[i].url }));
  state.comparison = comparison;
}

/** What to analyse, from the form; null (after saying why) when there's nothing valid. */
function readInput(): { text: string } | { entered: string; url: string; competitors: string[] } | null {
  if (state.mode === 'text') {
    const text = form.text().value.trim();
    if (!text) showToast('Paste some text or HTML to analyse', 'error');
    return text ? { text } : null;
  }
  const entered = form.url().value.trim();
  if (!entered) {
    showToast('Enter a URL to analyse', 'error');
    return null;
  }
  const check = validateUrl(entered);
  if (!check.valid) {
    checkPageUrl();
    showToast(check.error, 'error');
    return null;
  }
  checkCompetitorUrls();
  const { urls, problems } = readCompetitorUrls(check.url);
  for (const msg of problems) showToast(msg, 'error');
  return { entered, url: check.url, competitors: urls };
}

export async function runAnalysis(): Promise<void> {
  if (state.controller) return; // one analysis at a time
  const input = readInput();
  if (!input) return;

  const controller = new AbortController();
  state.controller = controller;
  const steps: Step[] =
    'text' in input
      ? ['read', 'analyse']
      : ['fetch', 'extract', ...(input.competitors.length ? (['competitors'] as const) : []), 'analyse', ...(input.competitors.length ? (['compare'] as const) : [])];
  startSteps(steps);
  setRunState('busy');
  setBusy(true);
  try {
    let source: Source;
    let competitors: Competitor[] = [];
    if ('text' in input) {
      source = sourceFromText(input.text);
    } else {
      source = await fetchSource(input.entered, input.url, controller.signal, async () => {
        setStep('extract', 'Extracting the readable content…');
        await nextFrame();
      });
      competitors = await fetchCompetitors(input.competitors, controller.signal);
    }
    if (controller.signal.aborted) throw abortError();
    setStep('analyse', 'Analysing the content and page…');
    await nextFrame();
    const results = analyseSource(source);
    const previous = 'url' in input ? previousRun(input.url, results.options.target) : null;
    Object.assign(state, { source, results, competitors, previousRun: previous, compareContextKey: null, extractedRendered: false, recsExpanded: false });
    clearTermFilter();
    if (fetchedCompetitors().length) {
      setStep('compare', 'Comparing with competitors…');
      await nextFrame();
    }
    refreshComparison();
    closeContext();
    renderResults(results);
    scrollResultsToTop();
    updateAddressBar();
    if ('url' in input) {
      saveHistory({
        params: toParams().toString(),
        url: input.entered,
        title: results.title || hostOf(input.url),
        score: results.score.overall,
        competitors: competitors.length,
        target: results.options.target,
        at: new Date().toISOString(),
        ...(previous ? { previous } : {})
      });
    }
    setRunState('done');
    const via = source.via ? ` via ${source.via}` : '';
    const compared = state.comparison ? `, compared with ${plural(state.comparison.competitorCount, 'competitor')}` : '';
    showToast(`Analysis complete: ${fmt(results.stats.wordsProcessed)} words${via}${compared}`, 'success');
  } catch (err) {
    if (isAbort(err)) {
      setRunState(state.results ? 'done' : 'ready');
      showToast('Analysis cancelled');
    } else {
      console.error(err);
      setRunState('failed');
      showToast(err instanceof Error && err.message ? err.message : 'Analysis failed. Check your input or connection.', 'error');
    }
  } finally {
    state.controller = null;
    setBusy(false);
  }
}

/** Option changes re-analyse the content already fetched. */
export function rerunFromCache(): void {
  readOptions();
  if (!state.source || state.controller) return;
  try {
    state.results = analyseSource(state.source);
    refreshComparison();
    renderResults(state.results);
    updateAddressBar();
  } catch (err) {
    showToast(err instanceof Error ? err.message : String(err), 'error');
  }
}

export function cancelAnalysis(): void {
  state.controller?.abort();
}
