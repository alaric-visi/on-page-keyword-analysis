/** Word tokens, stop words and sentence splitting. */

export const STOP_WORDS: ReadonlySet<string> = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'in', 'on', 'at', 'to', 'for', 'of', 'with', 'by',
  'is', 'are', 'was', 'were', 'be', 'been', 'being', 'have', 'has', 'had', 'do', 'does', 'did',
  'will', 'would', 'shall', 'should', 'may', 'might', 'must', 'can', 'could', 'i', 'you', 'he',
  'she', 'it', 'we', 'they', 'me', 'him', 'her', 'us', 'them', 'my', 'your', 'his',
  'its', 'our', 'their', 'this', 'that', 'these', 'those', 'am', 'what', 'which', 'who',
  'whom', 'whose', 'where', 'when', 'why', 'how', 'all', 'any', 'both', 'each', 'few',
  'more', 'most', 'other', 'some', 'such', 'no', 'nor', 'not', 'only', 'own', 'same',
  'so', 'than', 'too', 'very', 's', 't', 'just', 'don', 'now', 'also', 'about', 'after',
  'before', 'between', 'into', 'through', 'during', 'above', 'below', 'from', 'up', 'down',
  'out', 'off', 'over', 'under', 'again', 'further', 'then', 'once', 'here', 'there',
  'because', 'if', 'while', 'as', 'until', 'although', 'unless', 'since', 'like', 'get',
  'got', 'use', 'used', 'using', 'make', 'made', 'take', 'took', 'see', 'saw', 'go', 'went',
  'come', 'came', 'know', 'knew', 'think', 'thought', 'say', 'said', 'tell', 'told',
  'one', 'two', 'three', 'well', 'way', 'even', 'new', 'want', 'first', 'look', 'time',
  // Contractions (tokens keep internal apostrophes, so list them explicitly)
  "don't", "doesn't", "didn't", "isn't", "aren't", "wasn't", "weren't", "won't", "wouldn't",
  "can't", "couldn't", "shouldn't", "hasn't", "haven't", "hadn't", "mustn't", "i'm", "i've",
  "i'd", "i'll", "you're", "you've", "you'll", "you'd", "we're", "we've", "we'll", "we'd",
  "they're", "they've", "they'll", "they'd", "he'd", "he'll", "she'd", "she'll", "it'll"
]);

// --- Words -----------------------------------------------------------------------

const WORD_RE = /[\p{L}\p{N}]+(?:['-][\p{L}\p{N}]+)*/gu;

/** Split text into normalised lowercase word tokens (Unicode-aware). */
export function wordsOf(text: string): string[] {
  const s = String(text)
    .normalize('NFC')
    .toLowerCase()
    .replace(/\u00AD/g, '')
    .replace(/[\u2018\u2019\u02BC`\u00B4]/g, "'")
    .replace(/[\u2010\u2011]/g, '-')
    .replace(/[\u2012-\u2015]/g, ' ');
  const out: string[] = [];
  for (const m of s.matchAll(WORD_RE)) {
    const w = m[0].replace(/'s$/, '');
    if (w) out.push(w);
  }
  return out;
}

export interface Token {
  readonly w: string;
  /** Length in code points. */
  readonly len: number;
  /** No letters: a number. */
  readonly num: boolean;
  readonly stop: boolean;
}

const tokenCache = new Map<string, Token>();

/** Interned token for a word; tokens are shared and frozen. */
function makeToken(w: string): Token {
  let t = tokenCache.get(w);
  if (t) return t;
  t = Object.freeze({
    w,
    len: /[\uD800-\uDFFF]/.test(w) ? Array.from(w).length : w.length,
    num: !/\p{L}/u.test(w),
    stop: STOP_WORDS.has(w)
  });
  if (tokenCache.size > 200000) tokenCache.clear();
  tokenCache.set(w, t);
  return t;
}

export const tokensOf = (text: string): Token[] => wordsOf(text).map(makeToken);

// --- Sentences ---------------------------------------------------------------------

const ABBREVIATIONS = new Set([
  'mr', 'mrs', 'ms', 'dr', 'prof', 'sr', 'jr', 'st', 'vs', 'etc', 'e.g', 'i.e', 'fig', 'figs',
  'no', 'nos', 'vol', 'vols', 'approx', 'inc', 'ltd', 'co', 'corp', 'dept', 'est', 'al', 'cf',
  'ca', 'c', 'jan', 'feb', 'mar', 'apr', 'jun', 'jul', 'aug', 'sep', 'sept', 'oct', 'nov', 'dec',
  'mt', 'ft', 'gen', 'gov', 'rev', 'ed', 'eds', 'pp', 'p'
]);

const SENTENCE_END = /([.!?…]+)(["'”’)\]]*)\s+(?=["'“‘(\[]?[\p{Lu}\p{N}])/gu;

export function splitSentences(text: string): string[] {
  const out: string[] = [];
  let start = 0;
  SENTENCE_END.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = SENTENCE_END.exec(text)) !== null) {
    if (m[1] === '.') {
      const before = text.slice(start, m.index);
      const lastWord = (before.match(/(\S+)$/) || ['', ''])[1].replace(/^["'“‘(\[]+/, '');
      if (
        ABBREVIATIONS.has(lastWord.toLowerCase()) ||
        /^\p{Lu}$/u.test(lastWord) || // single initial: "J. Smith"
        /^(\p{L}\.)+\p{L}$/u.test(lastWord) // "U.S", "e.g"
      ) {
        continue;
      }
    }
    const end = m.index + m[1].length + m[2].length;
    const sentence = text.slice(start, end).trim();
    if (sentence) out.push(sentence);
    start = SENTENCE_END.lastIndex;
  }
  const rest = text.slice(start).trim();
  if (rest) out.push(rest);
  return out;
}
