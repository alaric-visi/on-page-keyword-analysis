import '@fontsource-variable/host-grotesk';
import './styles/index.css';
import { byId } from './ui/dom';
import { initControls, runFromLink } from './ui/controls';
import { applyParams } from './ui/form';
import { initHistory } from './ui/history';
import { initKeywords } from './ui/keywords';
import { initLayout } from './ui/layout';
import { initPrefs } from './ui/prefs';
import { initComparison } from './ui/render/compare';
import { initExtracted } from './ui/render/extracted';
import { initSummary } from './ui/render/summary';
import { runAnalysis } from './ui/run';
import { initSectionNav } from './ui/sections';
import { showToast } from './ui/status';

const ABOUT_HASH = '#about-keyword-analyser';

function initAboutDialog(): void {
  const about = byId<HTMLDialogElement>('about-dialog');
  const open = () => {
    if (!about.open) about.showModal();
  };
  byId('btn-about').addEventListener('click', open);
  byId('btn-close-about').addEventListener('click', () => about.close());
  about.addEventListener('click', (e) => {
    if (e.target === about) about.close();
  });
  about.addEventListener('close', () => {
    if (location.hash === ABOUT_HASH) history.replaceState(null, '', location.pathname + location.search);
  });
  if (location.hash === ABOUT_HASH) open();
}

// Module scripts run after the document is parsed, so every element is in place.
initLayout();
initSectionNav();
initPrefs();
initControls();
initSummary();
initComparison();
initKeywords();
initExtracted();
initHistory(
  (params) => {
    applyParams(params);
    runAnalysis();
  },
  () => showToast('History cleared')
);
initAboutDialog();
runFromLink();
