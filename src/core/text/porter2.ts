/** Porter2 (Snowball English) stemmer — matches snowballstem.org v3.1.1. */

const VOWELS = 'aeiouy';
const isV = (c: string | undefined): boolean => c !== undefined && VOWELS.indexOf(c) !== -1;

const EXCEPTIONS = new Map([
  ['skis', 'ski'], ['skies', 'sky'], ['idly', 'idl'], ['gently', 'gentl'], ['ugly', 'ugli'],
  ['early', 'earli'], ['only', 'onli'], ['singly', 'singl'], ['sky', 'sky'], ['news', 'news'],
  ['howe', 'howe'], ['atlas', 'atlas'], ['cosmos', 'cosmos'], ['bias', 'bias'], ['andes', 'andes']
]);
const R1_PREFIXES = ['gener', 'commun', 'arsen', 'past', 'univers', 'later', 'emerg', 'organ', 'inter'];
const byLength = <T extends string | [string, string]>(list: T[]): T[] =>
  list.sort((a, b) => (typeof b === 'string' ? b : b[0]).length - (typeof a === 'string' ? a : a[0]).length);
const STEP2 = byLength<[string, string]>([
  ['ization', 'ize'], ['ational', 'ate'], ['fulness', 'ful'], ['ousness', 'ous'], ['iveness', 'ive'],
  ['tional', 'tion'], ['biliti', 'ble'], ['lessli', 'less'], ['entli', 'ent'], ['ation', 'ate'],
  ['alism', 'al'], ['aliti', 'al'], ['ousli', 'ous'], ['iviti', 'ive'], ['fulli', 'ful'],
  ['enci', 'ence'], ['anci', 'ance'], ['abli', 'able'], ['izer', 'ize'], ['ator', 'ate'],
  ['alli', 'al'], ['ogist', 'og'], ['bli', 'ble'], ['ogi', 'og'], ['li', '']
]);
const STEP3 = byLength<[string, string]>([
  ['ational', 'ate'], ['tional', 'tion'], ['alize', 'al'], ['icate', 'ic'], ['iciti', 'ic'],
  ['ative', ''], ['ical', 'ic'], ['ness', ''], ['ful', '']
]);
const STEP4 = byLength([
  'ement', 'ance', 'ence', 'able', 'ible', 'ment', 'ant', 'ent', 'ism', 'ate', 'iti', 'ous',
  'ive', 'ize', 'ion', 'al', 'er', 'ic'
]);

function longestSuffix(word: string, suffixes: string[]): string | null {
  for (const s of suffixes) if (word.endsWith(s)) return s;
  return null;
}

/** Index just past the first non-vowel that follows a vowel, searching from `start`. */
function regionStart(w: string, start: number): number {
  let i = start;
  while (i < w.length && !isV(w[i])) i++;
  while (i < w.length && isV(w[i])) i++;
  return i < w.length ? i + 1 : w.length;
}

function endsShortSyllable(w: string): boolean {
  const n = w.length;
  if (n >= 3 && !isV(w[n - 3]) && isV(w[n - 2]) && 'aeiouywxY'.indexOf(w[n - 1]) === -1) return true;
  if (n === 2 && isV(w[0]) && !isV(w[1])) return true;
  return w.endsWith('past');
}

export function porter2(input: string): string {
  let w = String(input).toLowerCase();
  const exception = EXCEPTIONS.get(w);
  if (exception !== undefined) return exception;
  if (w.length < 3) return w;

  // Prelude
  if (w[0] === "'") w = w.slice(1);
  const chars = w.split('');
  if (chars[0] === 'y') chars[0] = 'Y';
  for (let i = 1; i < chars.length; i++) {
    if (chars[i] === 'y' && isV(chars[i - 1])) chars[i] = 'Y';
  }
  w = chars.join('');

  // Regions
  const prefix = R1_PREFIXES.find((p) => w.startsWith(p));
  const p1 = prefix ? prefix.length : regionStart(w, 0);
  const p2 = regionStart(w, p1);
  const inR1 = (suffixLen: number) => w.length - suffixLen >= p1;
  const inR2 = (suffixLen: number) => w.length - suffixLen >= p2;

  // Step 1a (with apostrophe step)
  const apos = longestSuffix(w, ["'s'", "'s", "'"]);
  if (apos) w = w.slice(0, -apos.length);
  const s1a = longestSuffix(w, ['sses', 'ied', 'ies', 'us', 'ss', 's']);
  if (s1a === 'sses') {
    w = w.slice(0, -2);
  } else if (s1a === 'ied' || s1a === 'ies') {
    const pre = w.slice(0, -3);
    w = pre + (pre.length >= 2 ? 'i' : 'ie');
  } else if (s1a === 's') {
    const pre = w.slice(0, -1);
    if (pre.length >= 2 && pre.slice(0, -1).split('').some(isV)) w = pre;
  }

  // Step 1b
  const s1b = longestSuffix(w, ['eedly', 'ingly', 'edly', 'eed', 'ing', 'ed']);
  if (s1b === 'eed' || s1b === 'eedly') {
    const pre = w.slice(0, -s1b.length);
    if (pre.length >= p1 && pre !== 'proc' && pre !== 'exc' && pre !== 'succ') w = pre + 'ee';
  } else if (s1b) {
    const pre = w.slice(0, -s1b.length);
    let handled = false;
    if (s1b === 'ing') {
      if (pre.length === 2 && pre[1] === 'y' && !isV(pre[0])) {
        w = pre[0] + 'ie';
        handled = true;
      } else if (['inn', 'out', 'cann', 'herr', 'earr', 'even'].indexOf(pre) !== -1) {
        handled = true;
      }
    }
    if (!handled && pre.split('').some(isV)) {
      w = pre;
      if (/(at|bl|iz)$/.test(w)) {
        w += 'e';
      } else if (/(bb|dd|ff|gg|mm|nn|pp|rr|tt)$/.test(w)) {
        if (!(w.length === 3 && 'aeo'.indexOf(w[0]) !== -1)) w = w.slice(0, -1);
      } else if (w.length === p1 && endsShortSyllable(w)) {
        w += 'e';
      }
    }
  }

  // Step 1c
  {
    const n = w.length;
    if (n >= 3 && (w[n - 1] === 'y' || w[n - 1] === 'Y') && !isV(w[n - 2])) w = w.slice(0, -1) + 'i';
  }

  // Step 2
  {
    const hit = STEP2.find(([s]) => w.endsWith(s));
    if (hit && inR1(hit[0].length)) {
      const [suf, rep] = hit;
      const before = w[w.length - suf.length - 1];
      if (suf === 'ogi') {
        if (before === 'l') w = w.slice(0, -suf.length) + rep;
      } else if (suf === 'li') {
        if (before !== undefined && 'cdeghkmnrt'.indexOf(before) !== -1) w = w.slice(0, -2);
      } else {
        w = w.slice(0, -suf.length) + rep;
      }
    }
  }

  // Step 3
  {
    const hit = STEP3.find(([s]) => w.endsWith(s));
    if (hit && inR1(hit[0].length)) {
      const [suf, rep] = hit;
      if (suf === 'ative') {
        if (inR2(suf.length)) w = w.slice(0, -suf.length);
      } else {
        w = w.slice(0, -suf.length) + rep;
      }
    }
  }

  // Step 4
  {
    const suf = longestSuffix(w, STEP4);
    if (suf && inR2(suf.length)) {
      if (suf === 'ion') {
        const before = w[w.length - 4];
        if (before === 's' || before === 't') w = w.slice(0, -3);
      } else {
        w = w.slice(0, -suf.length);
      }
    }
  }

  // Step 5
  if (w.endsWith('e')) {
    if (inR2(1) || (inR1(1) && !endsShortSyllable(w.slice(0, -1)))) w = w.slice(0, -1);
  } else if (w.endsWith('l')) {
    if (inR2(1) && w[w.length - 2] === 'l') w = w.slice(0, -1);
  }

  return w.replace(/Y/g, 'y');
}

const stemCache = new Map<string, string>();

/** Memoised porter2. */
export function stem(w: string): string {
  let s = stemCache.get(w);
  if (s === undefined) {
    s = porter2(w);
    if (stemCache.size > 200000) stemCache.clear();
    stemCache.set(w, s);
  }
  return s;
}
