/** Wiring for the source form, the keyboard shortcuts and the header actions. */
import { byId, downloadFile, el, isEditing, isMac } from './dom';
import { toCsv } from './export/csv';
import { toJson } from './export/json';
import { toMarkdown } from './export/markdown';
import { applyParams, checkPageUrl, form, initUrlChecks, listEnoughForGraph, selectMode, shareUrl, updateTextCount } from './form';
import { prepareGraphForPrint, prepareTableForPrint } from './keywords';
import { initMenu } from './menu';
import { cancelAnalysis, rerunFromCache, runAnalysis } from './run';
import { state, type InputMode } from './state';
import { copyText, showToast } from './status';
import { SAMPLE_PRESETS } from './labels';

const TARGET_DEBOUNCE_MS = 450;

function initModeTabs(): void {
  const tabs = [...document.querySelectorAll<HTMLElement>('.mode-tab')];
  tabs.forEach((tab, i) => {
    tab.addEventListener('click', () => selectMode(tab.dataset.mode as InputMode));
    tab.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      e.preventDefault();
      const next = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
      selectMode(next.dataset.mode as InputMode, true);
    });
  });
}

function initSource(): void {
  const presets = byId<HTMLSelectElement>('select-presets');
  for (const preset of SAMPLE_PRESETS) presets.add(new Option(preset.title, preset.url));
  presets.addEventListener('change', () => {
    if (!presets.value) return;
    form.url().value = presets.value;
    checkPageUrl();
    selectMode('url');
  });

  // The empty state offers the samples as one-click analyses
  byId('sample-list').replaceChildren(
    ...SAMPLE_PRESETS.map((preset) => {
      const chip = el('button', 'sample-chip', preset.short);
      chip.type = 'button';
      chip.title = `Analyse ${preset.url}`;
      chip.insertAdjacentHTML('afterbegin', '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" aria-hidden="true"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>');
      chip.addEventListener('click', () => {
        form.url().value = preset.url;
        checkPageUrl();
        selectMode('url');
        runAnalysis();
      });
      const li = el('li');
      li.appendChild(chip);
      return li;
    })
  );

  initUrlChecks();
  form.text().addEventListener('input', updateTextCount);
  form.url().addEventListener('keydown', (e) => {
    if (e.key === 'Enter') runAnalysis();
  });

  byId('btn-clear-input').addEventListener('click', () => {
    const field = state.mode === 'url' ? form.url() : form.text();
    field.value = '';
    if (state.mode === 'text') updateTextCount();
    else checkPageUrl();
    field.focus();
  });
}

/** Option changes re-analyse the content already fetched; the keyword fields wait for a pause in typing. */
function initOptions(): void {
  for (const input of [form.stopwords(), form.stem(), form.maxKeywords(), form.minPhrase()]) {
    input.addEventListener('change', rerunFromCache);
  }
  form.graphNodes().addEventListener('change', () => {
    listEnoughForGraph();
    rerunFromCache();
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  for (const field of [form.target(), form.secondary()]) {
    field.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(rerunFromCache, TARGET_DEBOUNCE_MS);
    });
    field.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      clearTimeout(timer);
      if (state.source) rerunFromCache();
      else runAnalysis();
    });
  }
}

/** Ctrl/⌘+Enter analyses from anywhere; "/" jumps to the URL or text box. */
function initShortcuts(): void {
  if (isMac()) for (const hint of document.querySelectorAll('.kbd-hint')) hint.textContent = '⌘ ↵';
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey) {
      e.preventDefault();
      runAnalysis();
    } else if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey && !isEditing(e.target) && !document.querySelector('dialog[open]')) {
      e.preventDefault();
      (state.mode === 'url' ? form.url() : form.text()).focus();
    }
  });
}

function initActions(): void {
  byId('btn-analyze').addEventListener('click', runAnalysis);
  byId('btn-cancel').addEventListener('click', cancelAnalysis);

  const menu = byId('export-menu');
  // On narrow screens the header's other actions live in this menu too, standing in for their buttons
  const proxies = [...menu.querySelectorAll<HTMLButtonElement>('[data-proxy]')];
  initMenu(byId<HTMLButtonElement>('btn-export'), menu, {
    onOpen: () => {
      for (const item of proxies) item.disabled = byId<HTMLButtonElement>(item.dataset.proxy ?? '').disabled;
    },
    onPick: (item) => {
      if (item.dataset.proxy) {
        byId(item.dataset.proxy).click();
        return;
      }
      const r = state.results;
      if (!r) return;
      const stamp = Date.now();
      if (item.dataset.format === 'csv') {
        downloadFile(`keyword-analysis-${stamp}.csv`, toCsv(r, state.comparison), 'text/csv;charset=utf-8');
        showToast('Exported CSV file', 'success');
      } else {
        downloadFile(`keyword-analysis-${stamp}.json`, toJson(r, state.comparison, state.competitors), 'application/json');
        showToast('Exported JSON file', 'success');
      }
    }
  });
  byId('btn-copy').addEventListener('click', () => {
    if (state.results) copyText(toMarkdown(state.results, state.comparison), 'Report copied to clipboard as Markdown');
  });
  byId('btn-share').addEventListener('click', () => copyText(shareUrl(), 'Link copied: it re-runs this analysis with the same options'));
  byId('btn-print').addEventListener('click', () => window.print());
}

/** Printing shows every section, the heading outline and the term table, with a title and date. */
function initPrint(): void {
  let outlineWasOpen: boolean | null = null;
  window.addEventListener('beforeprint', () => {
    const r = state.results;
    if (!r) return;
    byId('print-title').textContent = `Keyword analysis: ${r.title || r.url}`;
    byId('print-meta').textContent = `${r.url}. Analysed ${new Date(r.timestamp).toLocaleString('en-GB')}. Page score ${r.score.overall}/100.`;
    const outline = byId<HTMLDetailsElement>('outline-details');
    outlineWasOpen = outline.open;
    outline.open = true;
    prepareTableForPrint();
    prepareGraphForPrint();
  });
  window.addEventListener('afterprint', () => {
    if (outlineWasOpen === null) return;
    byId<HTMLDetailsElement>('outline-details').open = outlineWasOpen;
    outlineWasOpen = null;
  });
}

export function initControls(): void {
  initModeTabs();
  initSource();
  initOptions();
  initShortcuts();
  initActions();
  initPrint();
}

/** A link with ?url=… runs straight away. */
export function runFromLink(): void {
  if (applyParams(new URLSearchParams(location.search))) runAnalysis();
}
