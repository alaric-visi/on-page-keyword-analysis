/**
 * The analysis options last used, remembered in localStorage so the next visit starts with them.
 * A link with options (?url=…) still sets them for that run.
 */
import { form, setGraphNodes } from './form';

const PREFS_KEY = 'keyword-analyser:options:v1';

interface Prefs {
  stopwords: boolean;
  stem: boolean;
  intent: boolean;
  maxKeywords: string;
  minPhrase: string;
  graphNodes: string;
}

function read(): Partial<Prefs> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}');
    return value && typeof value === 'object' ? (value as Partial<Prefs>) : {};
  } catch {
    return {};
  }
}

function save(): void {
  const prefs: Prefs = {
    stopwords: form.stopwords().checked,
    stem: form.stem().checked,
    intent: form.intent().checked,
    maxKeywords: form.maxKeywords().value,
    minPhrase: form.minPhrase().value,
    graphNodes: form.graphNodes().value
  };
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Storage can be full or disabled; remembering options is a convenience
  }
}

/** Put the saved options in the form, then save whenever one changes. */
export function initPrefs(): void {
  const p = read();
  if (typeof p.stopwords === 'boolean') form.stopwords().checked = p.stopwords;
  if (typeof p.stem === 'boolean') form.stem().checked = p.stem;
  if (typeof p.intent === 'boolean') form.intent().checked = p.intent;
  if (typeof p.maxKeywords === 'string' && p.maxKeywords) form.maxKeywords().value = p.maxKeywords;
  if (typeof p.minPhrase === 'string' && p.minPhrase) form.minPhrase().value = p.minPhrase;
  if (typeof p.graphNodes === 'string' && Number(p.graphNodes)) setGraphNodes(Number(p.graphNodes));
  // Saved after the change's other handlers, which can correct values (e.g. more terms for the graph)
  for (const input of [form.stopwords(), form.stem(), form.intent(), form.maxKeywords(), form.minPhrase(), form.graphNodes()]) {
    input.addEventListener('change', () => queueMicrotask(save));
  }
}
