// @ts-nocheck
/**
 * ============================================================================
 * Keyword Analyser — Core analysis engine
 * Pure functions only (no UI). Loads as a classic <script> in the browser
 * (exposes window.KeywordCore) and as a CommonJS module in Node for tests.
 * ============================================================================
 */
const api = (function () {
  'use strict';

  // ---------------------------------------------------------------------------
  // 1. Constants
  // ---------------------------------------------------------------------------
  const STOP_WORDS = new Set([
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
    // Contractions (tokens now keep internal apostrophes, so list them explicitly)
    "don't", "doesn't", "didn't", "isn't", "aren't", "wasn't", "weren't", "won't", "wouldn't",
    "can't", "couldn't", "shouldn't", "hasn't", "haven't", "hadn't", "mustn't", "i'm", "i've",
    "i'd", "i'll", "you're", "you've", "you'll", "you'd", "we're", "we've", "we'll", "we'd",
    "they're", "they've", "they'll", "they'd", "he'd", "he'll", "she'd", "she'll", "it'll"
  ]);

  const INTENT_PATTERNS = {
    transactional: [
      'buy', 'purchase', 'order', 'shop', 'price', 'cheap', 'discount', 'deal', 'coupon',
      'sale', 'cost', 'pricing', 'subscription', 'checkout', 'cart', 'payment', 'shipping',
      'download', 'get', 'free', 'trial', 'demo', 'quote', 'book', 'reserve', 'hire'
    ],
    commercial: [
      'best', 'top', 'review', 'reviews', 'compare', 'comparison', 'vs', 'versus',
      'alternative', 'alternatives', 'recommended', 'rating', 'ratings', 'ranked',
      'affordable', 'premium', 'professional', 'enterprise', 'features', 'benefits'
    ],
    navigational: [
      'login', 'sign in', 'signup', 'register', 'account', 'dashboard', 'portal',
      'official', 'website', 'homepage', 'contact', 'support', 'help', 'faq',
      'about', 'location', 'address', 'phone', 'email', 'hours'
    ],
    informational: [
      'what', 'how', 'why', 'when', 'where', 'who', 'which', 'guide', 'tutorial',
      'learn', 'understand', 'explain', 'definition', 'meaning', 'example', 'examples',
      'tips', 'ideas', 'ways', 'steps', 'process', 'method', 'technique', 'strategy'
    ]
  };

  const GRAPH_NODE_LIMIT = 26;
  const LONG_SENTENCE_WORDS = 25;
  const READING_WPM = 238; // average silent reading speed for non-fiction (Brysbaert, 2019)
  const LATENT_WINDOW = 5;
  const CANONICAL_MIN_WORD_LENGTH = 2;

  // ---------------------------------------------------------------------------
  // 2. Porter2 (Snowball English) stemmer — matches snowballstem.org v3.1.1
  // ---------------------------------------------------------------------------
  const P2_VOWELS = 'aeiouy';
  const isV = (c) => c !== undefined && P2_VOWELS.indexOf(c) !== -1;
  const P2_EXCEPTIONS = new Map([
    ['skis', 'ski'], ['skies', 'sky'], ['idly', 'idl'], ['gently', 'gentl'], ['ugly', 'ugli'],
    ['early', 'earli'], ['only', 'onli'], ['singly', 'singl'], ['sky', 'sky'], ['news', 'news'],
    ['howe', 'howe'], ['atlas', 'atlas'], ['cosmos', 'cosmos'], ['bias', 'bias'], ['andes', 'andes']
  ]);
  const P2_R1_PREFIXES = ['gener', 'commun', 'arsen', 'past', 'univers', 'later', 'emerg', 'organ', 'inter'];
  const P2_STEP2 = [
    ['ization', 'ize'], ['ational', 'ate'], ['fulness', 'ful'], ['ousness', 'ous'], ['iveness', 'ive'],
    ['tional', 'tion'], ['biliti', 'ble'], ['lessli', 'less'], ['entli', 'ent'], ['ation', 'ate'],
    ['alism', 'al'], ['aliti', 'al'], ['ousli', 'ous'], ['iviti', 'ive'], ['fulli', 'ful'],
    ['enci', 'ence'], ['anci', 'ance'], ['abli', 'able'], ['izer', 'ize'], ['ator', 'ate'],
    ['alli', 'al'], ['ogist', 'og'], ['bli', 'ble'], ['ogi', 'og'], ['li', '']
  ].sort((a, b) => b[0].length - a[0].length);
  const P2_STEP3 = [
    ['ational', 'ate'], ['tional', 'tion'], ['alize', 'al'], ['icate', 'ic'], ['iciti', 'ic'],
    ['ative', ''], ['ical', 'ic'], ['ness', ''], ['ful', '']
  ].sort((a, b) => b[0].length - a[0].length);
  const P2_STEP4 = [
    'ement', 'ance', 'ence', 'able', 'ible', 'ment', 'ant', 'ent', 'ism', 'ate', 'iti', 'ous',
    'ive', 'ize', 'ion', 'al', 'er', 'ic'
  ].sort((a, b) => b.length - a.length);

  function longestSuffix(word, suffixes) {
    for (const s of suffixes) if (word.endsWith(s)) return s;
    return null;
  }

  /** Index just past the first non-vowel that follows a vowel, searching from `start`. */
  function p2RegionStart(w, start) {
    let i = start;
    while (i < w.length && !isV(w[i])) i++;
    while (i < w.length && isV(w[i])) i++;
    return i < w.length ? i + 1 : w.length;
  }

  function p2ShortV(w) {
    const n = w.length;
    if (n >= 3 && !isV(w[n - 3]) && isV(w[n - 2]) && 'aeiouywxY'.indexOf(w[n - 1]) === -1) return true;
    if (n === 2 && isV(w[0]) && !isV(w[1])) return true;
    return w.endsWith('past');
  }

  function porter2(input) {
    let w = String(input).toLowerCase();
    if (P2_EXCEPTIONS.has(w)) return P2_EXCEPTIONS.get(w);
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
    let p1 = w.length;
    let p2 = w.length;
    const prefix = P2_R1_PREFIXES.find((p) => w.startsWith(p));
    p1 = prefix ? prefix.length : p2RegionStart(w, 0);
    p2 = p2RegionStart(w, p1);
    const inR1 = (suffixLen) => w.length - suffixLen >= p1;
    const inR2 = (suffixLen) => w.length - suffixLen >= p2;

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
        } else if (w.length === p1 && p2ShortV(w)) {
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
      const hit = P2_STEP2.find(([s]) => w.endsWith(s));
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
      const hit = P2_STEP3.find(([s]) => w.endsWith(s));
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
      const suf = longestSuffix(w, P2_STEP4);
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
      if (inR2(1) || (inR1(1) && !p2ShortV(w.slice(0, -1)))) w = w.slice(0, -1);
    } else if (w.endsWith('l')) {
      if (inR2(1) && w[w.length - 2] === 'l') w = w.slice(0, -1);
    }

    return w.replace(/Y/g, 'y');
  }

  // ---------------------------------------------------------------------------
  // 3. Tokenising & sentence splitting
  // ---------------------------------------------------------------------------
  const ABBREVIATIONS = new Set([
    'mr', 'mrs', 'ms', 'dr', 'prof', 'sr', 'jr', 'st', 'vs', 'etc', 'e.g', 'i.e', 'fig', 'figs',
    'no', 'nos', 'vol', 'vols', 'approx', 'inc', 'ltd', 'co', 'corp', 'dept', 'est', 'al', 'cf',
    'ca', 'c', 'jan', 'feb', 'mar', 'apr', 'jun', 'jul', 'aug', 'sep', 'sept', 'oct', 'nov', 'dec',
    'mt', 'ft', 'gen', 'gov', 'rev', 'ed', 'eds', 'pp', 'p'
  ]);

  const SENTENCE_END = /([.!?…]+)(["'”’)\]]*)\s+(?=["'“‘(\[]?[\p{Lu}\p{N}])/gu;

  function splitSentences(text) {
    const out = [];
    let start = 0;
    SENTENCE_END.lastIndex = 0;
    let m;
    while ((m = SENTENCE_END.exec(text)) !== null) {
      if (m[1] === '.') {
        const before = text.slice(start, m.index);
        const lastWord = (before.match(/(\S+)$/) || ['', ''])[1].replace(/^["'“‘(\[]+/, '');
        const lower = lastWord.toLowerCase();
        if (
          ABBREVIATIONS.has(lower) ||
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

  const WORD_RE = /[\p{L}\p{N}]+(?:['-][\p{L}\p{N}]+)*/gu;

  /** Split text into normalised lowercase word tokens (Unicode-aware). */
  function wordsOf(text) {
    const s = String(text)
      .normalize('NFC')
      .toLowerCase()
      .replace(/\u00AD/g, '')
      .replace(/[\u2018\u2019\u02BC`\u00B4]/g, "'")
      .replace(/[\u2010\u2011]/g, '-')
      .replace(/[\u2012-\u2015]/g, ' ');
    const out = [];
    for (const m of s.matchAll(WORD_RE)) {
      const w = m[0].replace(/'s$/, '');
      if (w) out.push(w);
    }
    return out;
  }

  const tokenCache = new Map();
  function makeToken(w) {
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

  // ---------------------------------------------------------------------------
  // 4. HTML & plain-text extraction → blocks [{ type, level, text }]
  // ---------------------------------------------------------------------------
  /** Elements that never hold readable text (removed before counting page words). */
  const NON_TEXT_SELECTORS = ['script', 'style', 'noscript', 'iframe', 'svg', 'canvas', 'template', 'object', 'embed'];

  /** Page furniture removed before picking the main content. */
  const FURNITURE_SELECTORS = [
    'nav', 'footer', 'aside', 'button', 'select', 'textarea', 'input', 'dialog',
    '[hidden]', '[aria-hidden="true"]', '[role="navigation"]', '[role="banner"]',
    '[role="contentinfo"]', '[role="complementary"]', '[role="search"]',
    // MediaWiki / Wikipedia furniture
    '.mw-editsection', 'sup.reference', '.reflist', '.references', '.mw-references-wrap',
    '.navbox', '.navbox-styles', '.vertical-navbox', '.infobox', '.sidebar', '.metadata',
    '.ambox', '.hatnote', '.shortdescription', '.toc', '#toc', '.mw-jump-link', '.noprint',
    '.catlinks', '.mw-empty-elt', '.mw-cite-backlink', '#siteSub', '#contentSub',
    '.printfooter', '.mw-indicators', '#mw-navigation', '#mw-panel', '.vector-header',
    // Common site furniture
    '.cookie-banner', '#cookie-banner', '.cookie-consent', '.breadcrumb', '.breadcrumbs',
    '.share', '.social-share', '.related-posts', '#comments', '.comments'
  ];

  const BOILERPLATE_HEADINGS = new Set([
    'references', 'notes', 'notes and references', 'external links', 'see also', 'further reading',
    'bibliography', 'sources', 'citations', 'footnotes', 'works cited', 'explanatory notes',
    'general and cited references', 'cited works', 'general references', 'reference list'
  ]);

  const CONTENT_SELECTORS = [
    '.mw-parser-output', '#mw-content-text', '[itemprop="articleBody"]', 'article',
    '[role="main"]', 'main', '.post-content', '.entry-content', '.article-body',
    '.article-content', '.post-body', '#content', '.content', '#main-content', '#main'
  ];

  const BLOCK_TAGS = new Set([
    'P', 'DIV', 'SECTION', 'ARTICLE', 'MAIN', 'LI', 'UL', 'OL', 'DL', 'DT', 'DD', 'TABLE',
    'THEAD', 'TBODY', 'TFOOT', 'TR', 'TD', 'TH', 'CAPTION', 'BLOCKQUOTE', 'PRE', 'FIGURE',
    'FIGCAPTION', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BR', 'HR', 'ADDRESS', 'DETAILS',
    'SUMMARY', 'HEADER', 'FOOTER', 'ASIDE', 'NAV', 'CENTER', 'FORM', 'FIELDSET', 'LEGEND'
  ]);

  const CITATION_RE = /\[(?:\d+|[a-z]|[ivxlc]+|note \d+|nb \d+|citation needed|edit|clarification needed|when\?|who\?|which\?|according to whom\?|dubious(?: [–-] discuss)?|verification needed|better source needed)\]/gi;

  const collapse = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const textLength = (el) => collapse(el.textContent).length;

  function headingLevelOf(el) {
    if (/^H[1-6]$/.test(el.tagName)) return Number(el.tagName[1]);
    if (el.classList && el.classList.contains('mw-heading')) {
      const h = el.querySelector('h1, h2, h3, h4, h5, h6');
      return h ? Number(h.tagName[1]) : 0;
    }
    return 0;
  }

  /** Remove "References", "External links" etc. and everything up to the next heading of the same level. */
  function removeBoilerplateSections(doc) {
    doc.querySelectorAll('h2, h3, h4').forEach((h) => {
      if (!h.isConnected) return;
      const label = collapse(h.textContent).toLowerCase().replace(/\s*\[edit\]$/, '');
      if (!BOILERPLATE_HEADINGS.has(label)) return;
      const level = Number(h.tagName[1]);
      const wrapper = h.parentElement;
      const anchor = wrapper && wrapper.classList && wrapper.classList.contains('mw-heading') ? wrapper : h;
      const parent = anchor.parentElement;
      if (parent && parent.tagName === 'SECTION' && parent.querySelector('h1, h2, h3, h4, h5, h6') === h) {
        parent.remove();
        return;
      }
      let sib = anchor.nextElementSibling;
      while (sib) {
        const lvl = headingLevelOf(sib);
        if (lvl && lvl <= level) break;
        const next = sib.nextElementSibling;
        sib.remove();
        sib = next;
      }
      anchor.remove();
    });
  }

  /** Readability-lite fallback: the element that directly holds the most paragraph text. */
  function densestParagraphContainer(rootEl) {
    const scores = new Map();
    rootEl.querySelectorAll('p, pre, blockquote').forEach((p) => {
      const len = textLength(p);
      if (len < 40) return;
      const parent = p.parentElement;
      if (!parent) return;
      scores.set(parent, (scores.get(parent) || 0) + len);
      const grand = parent.parentElement;
      if (grand) scores.set(grand, (scores.get(grand) || 0) + len / 2);
    });
    let best = null;
    let bestScore = 0;
    scores.forEach((s, el) => {
      if (s > bestScore) {
        best = el;
        bestScore = s;
      }
    });
    if (!best || bestScore < 200) return null;
    // Climb when the article is split across sibling containers (e.g. one <div> per section)
    for (let i = 0; i < 2; i++) {
      const up = best.parentElement;
      if (up && (scores.get(up) || 0) > bestScore * 0.6) best = up;
      else break;
    }
    return best;
  }

  function collectBlocks(rootEl) {
    const blocks = [];
    let buf = '';
    let bufType = 'para';
    let bufLevel = 0;
    const flush = () => {
      const text = collapse(buf.replace(CITATION_RE, ' '));
      if (text && /[\p{L}\p{N}]/u.test(text)) blocks.push({ type: bufType, level: bufLevel, text });
      buf = '';
    };
    const walk = (node, ctxType, ctxLevel) => {
      for (const child of Array.from(node.childNodes)) {
        if (child.nodeType === 3) {
          if (!buf.trim()) {
            bufType = ctxType;
            bufLevel = ctxLevel;
          }
          buf += child.nodeValue;
        } else if (child.nodeType === 1) {
          const tag = child.tagName.toUpperCase();
          if (tag === 'BR' || tag === 'HR') {
            flush();
            continue;
          }
          if (!BLOCK_TAGS.has(tag)) {
            walk(child, ctxType, ctxLevel);
            continue;
          }
          flush();
          let type = ctxType;
          let level = ctxLevel;
          if (/^H[1-6]$/.test(tag)) {
            type = 'heading';
            level = Number(tag[1]);
          } else if (tag === 'LI' || tag === 'DT' || tag === 'DD') {
            type = 'list';
          } else if (tag === 'TD' || tag === 'TH' || tag === 'CAPTION') {
            type = 'cell';
          } else if (ctxType !== 'list' && ctxType !== 'cell' && ctxType !== 'heading') {
            type = 'para';
          }
          walk(child, type, level);
          flush();
        }
      }
    };
    walk(rootEl, 'para', 0);
    flush();
    return blocks;
  }

  // --- Page data for the on-page audit -------------------------------------
  const GENERIC_ANCHORS = new Set([
    'click here', 'click', 'here', 'read more', 'more', 'learn more', 'this link', 'link', 'this page',
    'continue', 'continue reading', 'go', 'find out more', 'see more', 'details', 'more info',
    'more information', 'this', 'view more'
  ]);

  const safeUrl = (href, base) => {
    try {
      return new URL(href, base);
    } catch (e) {
      return null;
    }
  };
  const hostKey = (host) => String(host).toLowerCase().replace(/^www\./, '');
  const PLACEHOLDER_BASE = 'https://page.invalid/';

  /** Top-level schema.org types from JSON-LD (including @graph members) and microdata. */
  function collectSchema(doc) {
    const types = new Set();
    let invalid = 0;
    const add = (t) => {
      if (typeof t === 'string' && t) types.add(t.replace(/^https?:\/\/schema\.org\//i, ''));
    };
    const addNode = (node) => {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) {
        node.forEach(addNode);
        return;
      }
      const t = node['@type'];
      if (Array.isArray(t)) t.forEach(add);
      else add(t);
      if (node['@graph']) addNode(node['@graph']);
      if (node.mainEntity && typeof node.mainEntity === 'object') addNode(node.mainEntity);
    };
    doc.querySelectorAll('script[type="application/ld+json"]').forEach((el) => {
      try {
        addNode(JSON.parse(el.textContent));
      } catch (e) {
        invalid += 1;
      }
    });
    doc.querySelectorAll('[itemtype]').forEach((el) => {
      if (el.parentElement && el.parentElement.closest('[itemscope]')) return; // nested item
      String(el.getAttribute('itemtype') || '').split(/\s+/).forEach((t) => add(t.split('/').pop()));
    });
    return { types: Array.from(types), invalid };
  }

  function metaByName(doc, name) {
    return Array.from(doc.querySelectorAll('meta[name]'))
      .filter((m) => String(m.getAttribute('name')).toLowerCase() === name)
      .map((m) => collapse(m.getAttribute('content')));
  }

  function metaByProperty(doc, prop) {
    const el = Array.from(doc.querySelectorAll('meta[property]'))
      .find((m) => String(m.getAttribute('property')).toLowerCase() === prop);
    return el ? collapse(el.getAttribute('content')) : '';
  }

  function linksWithRel(doc, rel) {
    return Array.from(doc.querySelectorAll('link[rel]'))
      .filter((l) => String(l.getAttribute('rel')).toLowerCase().split(/\s+/).indexOf(rel) !== -1);
  }

  /** Metadata gathered from the untouched document (before scripts and furniture are removed). */
  function collectPageData(doc, url, headAvailable) {
    const base = url || PLACEHOLDER_BASE;
    const titles = Array.from(doc.querySelectorAll('title')).filter((t) => !t.closest('svg'));
    const descriptions = metaByName(doc, 'description');
    const robotsContent = metaByName(doc, 'robots').concat(metaByName(doc, 'googlebot')).join(', ').toLowerCase();
    const canonicals = linksWithRel(doc, 'canonical');
    const canonicalHref = canonicals.length ? collapse(canonicals[0].getAttribute('href')) : '';
    const canonicalUrl = canonicalHref ? safeUrl(canonicalHref, base) : null;

    const images = Array.from(doc.querySelectorAll('img')).filter((img) => {
      if (img.closest('noscript')) return false;
      const w = img.getAttribute('width');
      const h = img.getAttribute('height');
      return !(w === '0' || w === '1' || h === '0' || h === '1');
    });
    const decorative = (img) => img.getAttribute('role') === 'presentation' || img.getAttribute('aria-hidden') === 'true';
    const missingAlt = images.filter((img) => !img.hasAttribute('alt') && !decorative(img));
    const fileName = (img) => {
      const src = img.getAttribute('src') || img.getAttribute('data-src') || '';
      const u = safeUrl(src, base);
      const name = u ? decodeURIComponent(u.pathname.split('/').pop() || '') : src;
      return name.slice(0, 60) || '(no src)';
    };

    const ctaTexts = Array.from(doc.querySelectorAll(
      'button, [role="button"], input[type="submit"], input[type="button"], a[class*="btn"], a[class*="button"]'
    ))
      .slice(0, 300)
      .map((el) => collapse(el.tagName === 'INPUT' ? el.getAttribute('value') : el.textContent))
      .filter(Boolean);

    return {
      url: url || null,
      headAvailable: !!headAvailable,
      title: { text: titles.length ? collapse(titles[0].textContent) : '', count: titles.length },
      metaDescription: { text: descriptions[0] || '', count: descriptions.length },
      robots: {
        content: robotsContent,
        noindex: /\b(noindex|none)\b/.test(robotsContent),
        nofollow: /\b(nofollow|none)\b/.test(robotsContent)
      },
      canonical: { count: canonicals.length, href: canonicalUrl ? canonicalUrl.href : canonicalHref },
      lang: collapse(doc.documentElement && doc.documentElement.getAttribute('lang')),
      viewport: metaByName(doc, 'viewport').length > 0,
      og: {
        title: metaByProperty(doc, 'og:title'),
        description: metaByProperty(doc, 'og:description'),
        image: metaByProperty(doc, 'og:image')
      },
      twitterCard: (metaByName(doc, 'twitter:card')[0] || ''),
      hreflangCount: linksWithRel(doc, 'alternate').filter((l) => l.hasAttribute('hreflang')).length,
      schema: collectSchema(doc),
      images: {
        total: images.length,
        missingAlt: missingAlt.length,
        emptyAlt: images.filter((img) => img.getAttribute('alt') === '').length,
        missingExamples: missingAlt.slice(0, 3).map(fileName),
        alts: images.map((img) => collapse(img.getAttribute('alt'))).filter(Boolean)
      },
      h1: Array.from(doc.querySelectorAll('h1')).map((h) => collapse(h.textContent)).filter(Boolean),
      ctaTexts,
      hasPasswordField: !!doc.querySelector('input[type="password"]'),
      pageWords: 0,
      links: null
    };
  }

  /** Links inside the main content. Without a page URL, relative links count as internal. */
  function collectLinks(rootEl, url) {
    const base = url || PLACEHOLDER_BASE;
    const pageHost = hostKey(new URL(base).hostname);
    const out = { total: 0, internal: 0, external: 0, nofollow: 0, empty: 0, generic: [] };
    rootEl.querySelectorAll('a[href]').forEach((a) => {
      const href = String(a.getAttribute('href') || '').trim();
      if (!href || href[0] === '#' || /^(javascript|mailto|tel|sms|data):/i.test(href)) return;
      out.total += 1;
      const u = safeUrl(href, base);
      if (u && hostKey(u.hostname) === pageHost) out.internal += 1;
      else out.external += 1;
      if (/\bnofollow\b/i.test(a.getAttribute('rel') || '')) out.nofollow += 1;
      const img = a.querySelector('img[alt]');
      const text = collapse(a.textContent) || collapse(a.getAttribute('aria-label')) || (img ? collapse(img.getAttribute('alt')) : '');
      if (!text) out.empty += 1;
      else if (GENERIC_ANCHORS.has(text.toLowerCase().replace(/[\s.…!:»›→>]+$/, ''))) out.generic.push(text);
    });
    return out;
  }

  function countWords(rootEl) {
    const walker = rootEl.ownerDocument.createTreeWalker(rootEl, 4); // text nodes
    const parts = [];
    while (walker.nextNode()) parts.push(walker.currentNode.nodeValue);
    return wordsOf(parts.join(' ')).length;
  }

  /**
   * Parse HTML into { title, blocks, text, page }.
   * env: { DOMParser, url, headAvailable } — headAvailable defaults to whether the
   * HTML contains a <head>, <title> or <meta> (pasted article fragments usually don't).
   */
  function extractFromHTML(html, env = {}) {
    const Parser = env.DOMParser || (typeof DOMParser !== 'undefined' ? DOMParser : null);
    if (!Parser) throw new Error('HTML parsing is not available in this environment');
    const raw = String(html);
    const doc = new Parser().parseFromString(raw, 'text/html');
    const url = env.url || null;
    const headAvailable = env.headAvailable !== undefined
      ? !!env.headAvailable
      : /<head[\s>]|<title[\s>]|<meta\s/i.test(raw.slice(0, 300000));

    const page = collectPageData(doc, url, headAvailable);
    const title = page.title.text || page.h1[0] || '';

    doc.querySelectorAll(NON_TEXT_SELECTORS.join(', ')).forEach((el) => el.remove());
    const body = doc.body || doc.documentElement;
    page.pageWords = countWords(body);

    doc.querySelectorAll(FURNITURE_SELECTORS.join(', ')).forEach((el) => el.remove());
    // Page headers are furniture; an <article>'s own <header> usually holds its title.
    doc.querySelectorAll('header').forEach((el) => {
      if (!el.closest('article, main, [role="main"]')) el.remove();
    });
    removeBoilerplateSections(doc);

    const bodyLen = textLength(body);
    let rootEl = null;
    for (const selector of CONTENT_SELECTORS) {
      let best = null;
      let bestLen = 0;
      doc.querySelectorAll(selector).forEach((el) => {
        const len = textLength(el);
        if (len > bestLen) {
          best = el;
          bestLen = len;
        }
      });
      if (best && bestLen >= 200 && bestLen >= bodyLen * 0.2) {
        rootEl = best;
        break;
      }
    }
    if (!rootEl) rootEl = densestParagraphContainer(body) || body;

    page.links = collectLinks(rootEl, url);
    const blocks = collectBlocks(rootEl);
    return { title, blocks, text: blocks.map((b) => b.text).join('\n'), page };
  }

  function blocksFromPlainText(text) {
    return String(text)
      .replace(/\r\n?/g, '\n')
      .split(/\n+/)
      .map(collapse)
      .filter((line) => /[\p{L}\p{N}]/u.test(line))
      .map((line) => {
        const listMatch = line.match(/^(?:[-*•–]|\d+[.)])\s+/);
        if (listMatch) return { type: 'list', level: 0, text: line.slice(listMatch[0].length) };
        const wordCount = line.split(' ').length;
        const isHeading = wordCount <= 10 && !/[.!?:;,"”’)]$/.test(line);
        return { type: isHeading ? 'heading' : 'para', level: 0, text: line };
      });
  }

  function looksLikeHTML(str) {
    const tags = String(str).match(/<\/?(?:html|head|body|div|p|span|article|section|main|header|footer|nav|h[1-6]|ul|ol|li|table|tr|td|a|br|img|meta|script|style|strong|em|b|i)\b[^>]*>/gi);
    return !!tags && tags.length >= 3;
  }

  /** Turn pasted input into a source. Pasted HTML is routed through the extractor. */
  function sourceFromText(input, env = {}) {
    if (looksLikeHTML(input)) {
      const extracted = extractFromHTML(input, env);
      return { kind: 'text', label: 'Pasted HTML', url: null, title: extracted.title, blocks: extracted.blocks, page: extracted.page };
    }
    return { kind: 'text', label: 'Pasted Text', url: null, title: '', blocks: blocksFromPlainText(input), page: null };
  }

  // ---------------------------------------------------------------------------
  // 5. Readability
  // ---------------------------------------------------------------------------
  const syllableCache = new Map();
  function countSyllables(word) {
    let n = syllableCache.get(word);
    if (n === undefined) {
      n = countSyllablesUncached(word);
      if (syllableCache.size > 200000) syllableCache.clear();
      syllableCache.set(word, n);
    }
    return n;
  }

  function countSyllablesUncached(word) {
    const parts = String(word).split('-');
    if (parts.length > 1) return parts.reduce((sum, p) => sum + countSyllablesUncached(p), 0);
    const w = word.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z]/g, '');
    if (w.length <= 3) return 1;
    const clean = w.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '').replace(/^y/, '');
    const matches = clean.match(/[aeiouy]{1,2}/g);
    return matches ? matches.length : 1;
  }

  function readingLevelLabel(score) {
    if (score >= 90) return 'Very Easy';
    if (score >= 80) return 'Easy';
    if (score >= 70) return 'Fairly Easy';
    if (score >= 60) return 'Standard';
    if (score >= 50) return 'Fairly Difficult';
    if (score >= 30) return 'Difficult';
    return 'Very Difficult';
  }

  /**
   * Flesch Reading Ease and Flesch–Kincaid grade over prose sentences ({ toks, prose });
   * headings and table cells are excluded.
   */
  function analyzeReadingLevel(sentences) {
    const prose = sentences.filter((s) => s.prose && s.toks.length);
    const set = prose.length ? prose : sentences.filter((s) => s.toks.length);
    let words = 0;
    let syllables = 0;
    let longSentences = 0;
    for (const s of set) {
      words += s.toks.length;
      if (s.toks.length > LONG_SENTENCE_WORDS) longSentences += 1;
      for (const t of s.toks) syllables += countSyllables(t.w);
    }
    if (!set.length || !words) {
      return { score: 0, level: 'N/A', grade: 0, sentences: 0, avgSentenceLength: 0, longSentences: 0, syllablesPerWord: 0 };
    }
    const wps = words / set.length;
    const spw = syllables / words;
    const score = Math.max(0, Math.min(100, Math.round(206.835 - 1.015 * wps - 84.6 * spw)));
    const grade = Math.max(0, 0.39 * wps + 11.8 * spw - 15.59);
    return {
      score,
      level: readingLevelLabel(score),
      grade: Math.round(grade * 10) / 10,
      sentences: set.length,
      avgSentenceLength: Math.round(wps * 10) / 10,
      longSentences,
      syllablesPerWord: Math.round(spw * 100) / 100
    };
  }

  /**
   * Moving-average type–token ratio: the share of distinct words in each window
   * of `size` tokens, averaged. Unlike a plain ratio it doesn't fall with length.
   */
  function movingTTR(tokens, size = 50) {
    if (!tokens.length) return 0;
    if (tokens.length < size) return new Set(tokens).size / tokens.length;
    const counts = new Map();
    let unique = 0;
    let sum = 0;
    for (let i = 0; i < tokens.length; i++) {
      const c = (counts.get(tokens[i]) || 0) + 1;
      counts.set(tokens[i], c);
      if (c === 1) unique += 1;
      if (i >= size) {
        const old = tokens[i - size];
        const oc = counts.get(old) - 1;
        counts.set(old, oc);
        if (oc === 0) unique -= 1;
      }
      if (i >= size - 1) sum += unique / size;
    }
    return sum / (tokens.length - size + 1);
  }

  // ---------------------------------------------------------------------------
  // 6. Search intent (whole-word matching)
  // ---------------------------------------------------------------------------
  function classifySearchIntent(keyword) {
    const words = String(keyword).toLowerCase().split(/[\s-]+/).filter(Boolean);
    const padded = ` ${words.join(' ')} `;
    const scores = {};
    for (const [intent, patterns] of Object.entries(INTENT_PATTERNS)) {
      scores[intent] = { score: 0, signals: [] };
      for (const pat of patterns) {
        const hit = pat.indexOf(' ') !== -1 ? padded.indexOf(` ${pat} `) !== -1 : words.indexOf(pat) !== -1;
        if (hit) {
          scores[intent].score += 1;
          scores[intent].signals.push(pat);
        }
      }
    }
    let maxIntent = 'informational';
    let maxScore = 0;
    for (const [intent, data] of Object.entries(scores)) {
      if (data.score > maxScore) {
        maxScore = data.score;
        maxIntent = intent;
      }
    }
    const total = Object.values(scores).reduce((sum, d) => sum + d.score, 0);
    const confidence = total > 0 ? maxScore / total : 0.35;
    return {
      intent: maxIntent,
      confidence: Math.max(0.3, Math.min(1, confidence)),
      signals: scores[maxIntent].signals
    };
  }

  // --- Page-level intent ----------------------------------------------------
  const QUESTION_HEADING = /^(what|how|why|when|where|who|which|can|could|does|do|did|is|are|should|will)\b/i;
  const INFO_TITLE = /\b(guide|tutorial|how to|tips|steps|explained|overview|introduction|history|definition|what is|what are|examples?)\b/i;
  const COMMERCIAL_TITLE = /\b(best|top \d+|top-rated|vs\.?|versus|reviews?|compared|comparison|alternatives?|buyer'?s guide)\b/i;
  const COMMERCIAL_HEADING = /\b(pros|cons|verdict|our pick|ratings?|winner|runner-up|how we tested)\b/i;
  const TRANSACTIONAL_CTA = /\b(add to (cart|basket|bag)|buy now|buy it now|checkout|book now|order now|shop now|get a quote|request a quote|free trial|subscribe now|pre-?order)\b/i;
  const NAV_TITLE = /\b(log ?in|sign ?in|contact us|about us|my account)\b/i;
  const NAV_PATH = /\/(about|about-us|contact|contact-us|login|log-in|signin|sign-in|account|my-account|support)\/?$/i;
  const PRICE_RE = /(?:[£$€¥]\s?\d[\d,]*(?:\.\d{1,2})?|\b\d[\d,]*(?:\.\d{2})?\s?(?:USD|GBP|EUR)\b)/g;
  const SCHEMA_INTENT = {
    informational: ['Article', 'NewsArticle', 'BlogPosting', 'TechArticle', 'ScholarlyArticle', 'HowTo', 'FAQPage', 'QAPage', 'Recipe', 'Course', 'DefinedTerm'],
    commercial: ['Review', 'AggregateRating', 'ItemList'],
    transactional: ['Product', 'ProductGroup', 'Offer', 'AggregateOffer'],
    navigational: ['Organization', 'LocalBusiness', 'ContactPage', 'AboutPage', 'ProfilePage', 'WebSite']
  };
  const INTENT_PREFERENCE = ['transactional', 'commercial', 'navigational', 'informational'];

  /**
   * What kind of search the page as a whole serves, from page-level evidence:
   * schema types, calls to action, prices, title/heading wording and URL.
   * ctx: { page, blocks, url, title, contentWords, text }
   */
  function classifyPageIntent(ctx) {
    const score = { informational: 0, commercial: 0, transactional: 0, navigational: 0 };
    const evidence = { informational: [], commercial: [], transactional: [], navigational: [] };
    const add = (intent, points, why) => {
      score[intent] += points;
      evidence[intent].push(why);
    };
    const page = ctx.page;
    const headings = ctx.blocks.filter((b) => b.type === 'heading');
    const h1s = page ? page.h1 : headings.filter((h) => h.level === 1).map((h) => h.text);
    const main = [ctx.title || ''].concat(h1s).filter(Boolean).join(' | ');
    const sub = headings.filter((h) => h.level !== 1).map((h) => h.text);

    if (page) {
      let specificSchema = false;
      for (const intent of ['informational', 'commercial', 'transactional']) {
        const hit = page.schema.types.filter((t) => SCHEMA_INTENT[intent].indexOf(t) !== -1);
        if (hit.length) {
          add(intent, intent === 'transactional' ? 3 : 2, `${hit.join(', ')} schema`);
          specificSchema = true;
        }
      }
      const nav = page.schema.types.filter((t) => SCHEMA_INTENT.navigational.indexOf(t) !== -1);
      if (nav.length && !specificSchema) add('navigational', 1, `${nav.join(', ')} schema`);
      if (page.hasPasswordField) add('navigational', 3, 'a password field');
      const cta = page.ctaTexts.find((t) => TRANSACTIONAL_CTA.test(t));
      if (cta) add('transactional', 2, `a “${cta.slice(0, 30)}” button`);
    }
    if (ctx.url) {
      const u = safeUrl(ctx.url);
      if (u && (u.pathname === '/' || u.pathname === '')) add('navigational', 2, 'homepage URL');
      else if (u && NAV_PATH.test(u.pathname)) add('navigational', 2, `${u.pathname} URL`);
    }
    const commercialTitle = main.match(COMMERCIAL_TITLE);
    if (commercialTitle) add('commercial', 3, `title or H1 contains “${commercialTitle[0]}”`);
    const infoTitle = main.match(INFO_TITLE);
    if (infoTitle) add('informational', 2, `title or H1 contains “${infoTitle[0]}”`);
    const navTitle = main.match(NAV_TITLE);
    if (navTitle) add('navigational', 1, `title or H1 contains “${navTitle[0]}”`);

    const questions = sub.filter((h) => QUESTION_HEADING.test(h) || /\?$/.test(h)).length;
    if (questions) add('informational', Math.min(3, questions), `${questions} question-style heading${questions === 1 ? '' : 's'}`);
    const reviewHeads = sub.filter((h) => COMMERCIAL_HEADING.test(h)).length;
    if (reviewHeads) add('commercial', Math.min(2, reviewHeads), `${reviewHeads} review-style heading${reviewHeads === 1 ? '' : 's'}`);
    const prices = (String(ctx.text || '').match(PRICE_RE) || []).length;
    if (prices >= 3) add('transactional', 2, `${prices} prices mentioned`);
    if (ctx.contentWords > 800) add('informational', 1, 'long-form content');

    let best = 'informational';
    let bestScore = 0;
    for (const intent of INTENT_PREFERENCE) {
      if (score[intent] > bestScore) {
        best = intent;
        bestScore = score[intent];
      }
    }
    const total = Object.values(score).reduce((a, b) => a + b, 0);
    if (!bestScore) {
      return ctx.contentWords >= 300
        ? { intent: 'informational', confidence: 0.4, evidence: ['text with no commercial, transactional or navigational signals'], scores: score }
        : { intent: 'unclear', confidence: 0, evidence: [], scores: score };
    }
    return {
      intent: best,
      confidence: Math.round((bestScore / total) * 100) / 100,
      evidence: evidence[best].slice(0, 4),
      scores: score
    };
  }

  // ---------------------------------------------------------------------------
  // 7. Background word frequencies (optional data file: wordfreq-en.js)
  // ---------------------------------------------------------------------------
  let backgroundOverride;
  function setBackground(bg) {
    backgroundOverride = bg;
  }
  function getBackground() {
    if (backgroundOverride !== undefined) return backgroundOverride;
    return (typeof window !== 'undefined' && window.KeywordBackground) ||
           (typeof globalThis !== 'undefined' && globalThis.KeywordBackground) || null;
  }

  function zipfOf(word, bg) {
    const z = bg.zipf(word);
    if (z !== undefined) return z;
    if (word.indexOf('-') !== -1) {
      return Math.min(...word.split('-').filter(Boolean).map((p) => {
        const pz = bg.zipf(p);
        return pz === undefined ? bg.floor : pz;
      }));
    }
    return bg.floor;
  }

  /**
   * IDF estimated from general English: −log10 P(word) = 9 − Zipf.
   * For phrases, the mean over the phrase's content words.
   */
  function idfOf(surface) {
    const bg = getBackground();
    if (!bg) return null;
    const all = String(surface).split(' ').filter(Boolean);
    const parts = all.filter((p) => !STOP_WORDS.has(p));
    const use = parts.length ? parts : all;
    if (!use.length) return null;
    return use.reduce((sum, p) => sum + (9 - zipfOf(p, bg)), 0) / use.length;
  }

  // ---------------------------------------------------------------------------
  // 8. Checks and scoring
  // ---------------------------------------------------------------------------
  /*
   * Thresholds. Readability, depth and title/description lengths follow common
   * guidance. Repetition and stuffing were calibrated on the 500 texts of the
   * Brown corpus: 95% keep at least 80% distinct words per 50-content-word
   * window, and 99% keep their most frequent content word under 4% of words.
   */
  const THRESHOLDS = {
    readability: { good: 50, warning: 30 },
    depth: { good: 600, warning: 300 },
    repetition: { good: 0.78, warning: 0.68 },
    stuffing: { warning: 4, poor: 6 },
    title: { min: 30, max: 60 },
    description: { min: 70, max: 160 },
    altMissing: 0.2
  };
  const STATUS_POINTS = { good: 100, warning: 60, poor: 20 };
  const STATUS_ORDER = { poor: 0, warning: 1, good: 2, info: 3, na: 4 };
  const GROUP_WEIGHTS = { content: 0.4, onPage: 0.35, target: 0.25 };

  /** status: good | warning | poor (scored), info | na (shown, not scored). */
  function makeCheck(group, id, label, status, value, detail, recommendation, weight) {
    const scored = STATUS_POINTS[status] !== undefined;
    return {
      group,
      id,
      label,
      status,
      value: String(value),
      detail,
      recommendation: (status === 'warning' || status === 'poor') && recommendation ? recommendation : null,
      weight: scored ? weight : 0
    };
  }

  const fmt = (n) => Number(n).toLocaleString('en-GB');
  const pct1 = (n) => `${(Math.round(n * 10) / 10).toFixed(1)}%`;
  const plural = (n, word, many) => `${fmt(n)} ${n === 1 ? word : many || `${word}s`}`;
  const quote = (s, max = 70) => {
    const t = collapse(s);
    return `“${t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t}”`;
  };
  const stuffingStatus = (d) => (d > THRESHOLDS.stuffing.poor ? 'poor' : d >= THRESHOLDS.stuffing.warning ? 'warning' : 'good');

  function contentChecks(m) {
    const G = 'content';
    const T = THRESHOLDS;
    const r = m.reading;
    const out = [];

    const readStatus = r.score >= T.readability.good ? 'good' : r.score >= T.readability.warning ? 'warning' : 'poor';
    out.push(makeCheck(G, 'readability', 'Readability', readStatus, `${r.score} (${r.level})`,
      `Flesch Reading Ease on paragraph text (headings and tables excluded), based on sentence length and syllables per word. Higher is easier; 50+ suits a general web audience. US grade level ${r.grade}.`,
      r.longSentences > 0
        ? `${plural(r.longSentences, 'sentence')} run${r.longSentences === 1 ? 's' : ''} over ${LONG_SENTENCE_WORDS} words, and the average is ${r.avgSentenceLength} words. Splitting the longest sentences is the quickest way to make the text easier to read.`
        : `Words average ${r.syllablesPerWord} syllables. Plainer alternatives to long words would make the text easier to read.`,
      3));

    const depthStatus = m.words >= T.depth.good ? 'good' : m.words >= T.depth.warning ? 'warning' : 'poor';
    out.push(makeCheck(G, 'depth', 'Depth', depthStatus, plural(m.words, 'word'),
      'Words in the main content. There’s no ideal length, but very short pages can struggle to cover a topic fully.',
      `The main content is ${plural(m.words, 'word')}. If searchers need more detail on this topic, consider expanding it; if the page already answers the question, it can stay short.`,
      2));

    const variety = Math.round(m.mattr * 100);
    const repStatus = m.mattr >= T.repetition.good ? 'good' : m.mattr >= T.repetition.warning ? 'warning' : 'poor';
    out.push(makeCheck(G, 'repetition', 'Word variety', repStatus, `${variety}%`,
      'Share of distinct words in each 50-word stretch of content words, averaged (a moving-average type–token ratio). Unlike a simple unique-words ratio, it doesn’t fall as text gets longer. About 95% of published prose scores 80% or more.',
      `Wording is repetitive: ${variety}% distinct words per 50-word stretch, where most published prose scores 80% or more. The most repeated words are ${m.topWords.slice(0, 3).map((w) => `“${w}”`).join(', ')}; vary them where it reads naturally.`,
      2));

    out.push(makeCheck(G, 'stuffing', 'Keyword repetition', m.topWord ? stuffingStatus(m.topDensity) : 'na',
      m.topWord ? `“${m.topWord}” ${pct1(m.topDensity)}` : '—',
      'Share of all words taken by the most frequent content word. Keyword density isn’t a ranking factor; this only flags unusually heavy repetition. In a sample of 500 published texts, 99% stayed under 4%.',
      `“${m.topWord}” makes up ${pct1(m.topDensity)} of all words, which is unusually high and can read as keyword stuffing. Replace some uses with synonyms or pronouns where it reads naturally.`,
      2));

    // Scales for range bars: where the value sits relative to the poor / warning / good bands
    const scales = {
      readability: { value: r.score, min: 0, max: 100, bands: [[0, T.readability.warning, 'poor'], [T.readability.warning, T.readability.good, 'warning'], [T.readability.good, 100, 'good']], unit: '' },
      depth: { value: m.words, min: 0, max: 1500, bands: [[0, T.depth.warning, 'poor'], [T.depth.warning, T.depth.good, 'warning'], [T.depth.good, 1500, 'good']], unit: ' words' },
      repetition: { value: variety, min: 50, max: 100, bands: [[50, T.repetition.warning * 100, 'poor'], [T.repetition.warning * 100, T.repetition.good * 100, 'warning'], [T.repetition.good * 100, 100, 'good']], unit: '%' },
      stuffing: { value: Math.round(m.topDensity * 10) / 10, min: 0, max: 10, bands: [[0, T.stuffing.warning, 'good'], [T.stuffing.warning, T.stuffing.poor, 'warning'], [T.stuffing.poor, 10, 'poor']], unit: '%' }
    };
    for (const c of out) if (scales[c.id] && c.status !== 'na') c.scale = scales[c.id];
    return out;
  }

  const sameUrl = (a, b) => {
    const norm = (x) => {
      const u = safeUrl(x);
      if (!u) return String(x);
      const path = u.pathname.length > 1 ? u.pathname.replace(/\/+$/, '') : u.pathname;
      return `${hostKey(u.hostname)}${path}${u.search}`;
    };
    return norm(a) === norm(b);
  };

  const HTTP_THRESHOLDS = { ttfbGood: 600, ttfbWarning: 1500, uncompressedBytes: 20000 };

  /** Checks that need the HTTP response (status, redirects, headers, timing) from the site's own proxy. */
  function httpChecks(h) {
    const G = 'onPage';
    const out = [];
    const statusText = `${h.status}${h.statusText ? ` ${h.statusText}` : ''}`;
    out.push(h.status >= 200 && h.status < 300 && h.status !== 204
      ? makeCheck(G, 'status', 'HTTP status', h.status === 200 ? 'good' : 'warning', statusText,
        'The status code the server returned for the final URL.', `The page returned ${statusText} rather than 200 OK. Check that this is intended.`, 3)
      : makeCheck(G, 'status', 'HTTP status', 'poor', statusText, 'The status code the server returned for the final URL.',
        `The page returned ${statusText}. Search engines won’t index a page that doesn’t return 200 OK.`, 5));

    const hops = h.redirects || [];
    const detail = 'Redirects between the URL you entered and the page that was analysed. Each hop adds delay; temporary redirects (302, 307) don’t tell search engines the move is permanent.';
    if (!hops.length) {
      out.push(makeCheck(G, 'redirects', 'Redirects', 'good', 'None', detail, null, 2));
    } else {
      const chain = hops.map((r) => r.status).join(' → ');
      const temporary = hops.find((r) => r.status === 302 || r.status === 307);
      if (hops.length >= 2) {
        out.push(makeCheck(G, 'redirects', 'Redirects', 'warning', `${hops.length} hops (${chain})`, detail,
          `The URL goes through ${hops.length} redirects (${chain}) before reaching ${h.finalUrl}. Link to the final URL directly, and make each old URL redirect straight there.`, 2));
      } else if (temporary) {
        out.push(makeCheck(G, 'redirects', 'Redirects', 'warning', `1 temporary (${temporary.status})`, detail,
          `The URL uses a temporary ${temporary.status} redirect to ${h.finalUrl}. If the move is permanent, use a 301 or 308 so search engines transfer signals to the new URL.`, 2));
      } else {
        out.push(makeCheck(G, 'redirects', 'Redirects', 'info', `1 permanent (${hops[0].status})`,
          `${detail} One permanent redirect is fine, but internal links should point at ${h.finalUrl} directly.`, null, 0));
      }
    }

    const finalUrl = safeUrl(h.finalUrl);
    out.push(finalUrl && finalUrl.protocol === 'https:'
      ? makeCheck(G, 'https', 'HTTPS', 'good', 'Yes', 'Whether the final page is served over a secure connection.', null, 2)
      : makeCheck(G, 'https', 'HTTPS', 'poor', 'No', 'Whether the final page is served over a secure connection.',
        'The page is served over plain HTTP. Serve it over HTTPS and redirect HTTP to HTTPS; browsers mark HTTP pages as not secure.', 3));

    const ms = h.timing && typeof h.timing.ttfbMs === 'number' ? h.timing.ttfbMs : null;
    if (ms !== null) {
      const st = ms < HTTP_THRESHOLDS.ttfbGood ? 'good' : ms < HTTP_THRESHOLDS.ttfbWarning ? 'warning' : 'poor';
      out.push(makeCheck(G, 'ttfb', 'Server response time', st, `${fmt(ms)} ms`,
        'Time to first byte for the final page, measured from the analyser’s server in the US, so distance adds some delay. Under 600 ms is good.',
        `The server took ${fmt(ms)} ms to start responding. Page caching, a CDN or faster hosting would help visitors and crawlers.`, 1));
    }

    const enc = (h.headers && h.headers['content-encoding']) || '';
    const kb = Math.round((h.bytes || 0) / 1024);
    if (enc) {
      out.push(makeCheck(G, 'compression', 'Compression', 'good', enc, 'Whether the HTML is compressed in transit (gzip, Brotli or zstd).', null, 1));
    } else if ((h.bytes || 0) > HTTP_THRESHOLDS.uncompressedBytes) {
      out.push(makeCheck(G, 'compression', 'Compression', 'warning', 'None', 'Whether the HTML is compressed in transit (gzip, Brotli or zstd).',
        `The ${fmt(kb)} KB of HTML is sent uncompressed. Turning on gzip or Brotli compression would make it download several times faster.`, 1));
    }
    return out;
  }

  /** Parse a canonical URL from an HTTP Link header, if present. */
  function canonicalFromLinkHeader(link, base) {
    const m = String(link || '').match(/<([^>]+)>\s*;[^,]*rel="?canonical"?/i);
    if (!m) return '';
    const u = safeUrl(m[1], base || undefined);
    return u ? u.href : m[1];
  }

  /** ctx: { blocks, contentWords, url, target, http } */
  function onPageChecks(page, ctx) {
    const G = 'onPage';
    const T = THRESHOLDS;
    const out = ctx.http ? httpChecks(ctx.http) : [];
    const head = page.headAvailable;
    const naHead = (id, label) => makeCheck(G, id, label, 'na', 'Not available',
      'This source didn’t include the page’s <head>, so this can’t be checked.', null, 0);

    // Title
    if (!head) {
      out.push(naHead('title', 'Title tag'));
    } else {
      const t = page.title.text;
      const len = Array.from(t).length;
      const detail = `Shown as the clickable headline in search results, which display roughly the first ${T.title.max} characters (the real limit is about 600 pixels).`;
      if (!t) {
        out.push(makeCheck(G, 'title', 'Title tag', 'poor', 'Missing', detail,
          `Add a <title> tag that describes the page in about ${T.title.min}–${T.title.max} characters${ctx.target ? ` and includes “${ctx.target}”` : ''}.`, 3));
      } else if (page.title.count > 1) {
        out.push(makeCheck(G, 'title', 'Title tag', 'warning', `${page.title.count} title tags`, detail,
          `The page has ${page.title.count} <title> tags. Keep one; only one is used.`, 3));
      } else if (len > T.title.max) {
        out.push(makeCheck(G, 'title', 'Title tag', 'warning', `${len} characters`, detail,
          `The title is ${len} characters, so ${quote(t, 90)} may be cut off in results. Put the most important words first or shorten it.`, 3));
      } else if (len < T.title.min) {
        out.push(makeCheck(G, 'title', 'Title tag', 'warning', `${len} characters`, detail,
          `The title ${quote(t)} is only ${len} characters. A more descriptive title of ${T.title.min}–${T.title.max} characters gives searchers more reason to click.`, 3));
      } else {
        out.push(makeCheck(G, 'title', 'Title tag', 'good', `${len} characters`, detail, null, 3));
      }
    }

    // Meta description
    if (!head) {
      out.push(naHead('description', 'Meta description'));
    } else {
      const d = page.metaDescription.text;
      const len = Array.from(d).length;
      const detail = `Often used as the snippet under the headline in results, though search engines may rewrite it. About ${T.description.min}–${T.description.max} characters fits.`;
      if (!d) {
        out.push(makeCheck(G, 'description', 'Meta description', 'warning', 'Missing', detail,
          `Add a meta description of roughly ${T.description.min}–${T.description.max} characters that summarises the page${ctx.target ? ` and includes “${ctx.target}”` : ''}; otherwise search engines pick a snippet from the text.`, 2));
      } else if (page.metaDescription.count > 1) {
        out.push(makeCheck(G, 'description', 'Meta description', 'warning', `${page.metaDescription.count} tags`, detail,
          `The page has ${page.metaDescription.count} meta descriptions. Keep one.`, 2));
      } else if (len > T.description.max) {
        out.push(makeCheck(G, 'description', 'Meta description', 'warning', `${len} characters`, detail,
          `The meta description is ${len} characters and will likely be cut off around ${T.description.max}. Front-load the key message.`, 2));
      } else if (len < T.description.min) {
        out.push(makeCheck(G, 'description', 'Meta description', 'warning', `${len} characters`, detail,
          `The meta description is only ${len} characters. A fuller summary (${T.description.min}–${T.description.max} characters) gives searchers more reason to click.`, 2));
      } else {
        out.push(makeCheck(G, 'description', 'Meta description', 'good', `${len} characters`, detail, null, 2));
      }
    }

    // H1
    {
      const n = page.h1.length;
      const detail = 'The main heading on the page. One clear H1 helps readers, assistive technology and search engines identify the topic.';
      if (n === 0) {
        out.push(makeCheck(G, 'h1', 'H1 heading', 'poor', 'Missing', detail,
          `Add one H1 heading that states what the page is about${ctx.target ? `, ideally including “${ctx.target}”` : ''}.`, 3));
      } else if (n > 1) {
        out.push(makeCheck(G, 'h1', 'H1 heading', 'warning', `${n} H1s`, detail,
          `The page has ${n} H1 headings (${page.h1.slice(0, 2).map((h) => quote(h, 40)).join(', ')}${n > 2 ? ', …' : ''}). Multiple H1s are allowed, but a single clear H1 is easier for readers and tools to interpret.`, 2));
      } else {
        out.push(makeCheck(G, 'h1', 'H1 heading', 'good', quote(page.h1[0], 50), detail, null, 3));
      }
    }

    // Heading structure (within the main content)
    {
      const hs = ctx.blocks.filter((b) => b.type === 'heading' && b.level > 0);
      const subCount = hs.filter((h) => h.level >= 2).length;
      let skip = null;
      for (let i = 1; i < hs.length; i++) {
        if (hs[i].level > hs[i - 1].level + 1) {
          skip = [hs[i - 1], hs[i]];
          break;
        }
      }
      const detail = 'Subheadings in the main content and whether their levels nest without gaps (H2, then H3, and so on).';
      if (ctx.contentWords > 600 && subCount === 0) {
        out.push(makeCheck(G, 'headings', 'Heading structure', 'warning', 'No subheadings', detail,
          `The content runs to ${plural(ctx.contentWords, 'word')} with no subheadings. Break it up with H2/H3 headings so readers and search engines can scan its structure.`, 2));
      } else if (skip) {
        out.push(makeCheck(G, 'headings', 'Heading structure', 'warning', `H${skip[0].level} → H${skip[1].level}`, detail,
          `Heading levels skip from H${skip[0].level} ${quote(skip[0].text, 40)} to H${skip[1].level} ${quote(skip[1].text, 40)}. Use the next level down so the outline nests properly.`, 2));
      } else {
        out.push(makeCheck(G, 'headings', 'Heading structure', 'good', plural(subCount, 'subheading'), detail, null, 2));
      }
    }

    // Indexability: robots meta tag and, when the site's proxy is used, the X-Robots-Tag header
    const headerRobots = ctx.http && ctx.http.headers ? String(ctx.http.headers['x-robots-tag'] || '').toLowerCase() : '';
    const headerNoindex = /\b(noindex|none)\b/.test(headerRobots);
    const headerNofollow = /\b(nofollow|none)\b/.test(headerRobots);
    if (!head && !ctx.http) {
      out.push(naHead('indexable', 'Indexable'));
    } else {
      const detail = ctx.http
        ? 'Checks the robots meta tag and the X-Robots-Tag HTTP header.'
        : 'Checks the robots meta tag. The X-Robots-Tag HTTP header is only visible through the site’s own fetch proxy.';
      const metaNoindex = head && page.robots.noindex;
      const metaNofollow = head && page.robots.nofollow;
      if (metaNoindex || headerNoindex) {
        const where = metaNoindex && headerNoindex ? 'Both the robots meta tag and the X-Robots-Tag header'
          : metaNoindex ? `The robots meta tag (“${page.robots.content}”)` : `The X-Robots-Tag header (“${headerRobots}”)`;
        out.push(makeCheck(G, 'indexable', 'Indexable', 'poor', 'noindex', detail,
          `${where} asks search engines not to index this page. Remove “noindex” if the page should appear in results.`, 5));
      } else if (metaNofollow || headerNofollow) {
        out.push(makeCheck(G, 'indexable', 'Indexable', 'warning', 'nofollow', detail,
          `${metaNofollow ? 'The robots meta tag' : 'The X-Robots-Tag header'} says “nofollow”, so search engines won’t follow this page’s links. Remove it unless that’s intended.`, 3));
      } else {
        out.push(makeCheck(G, 'indexable', 'Indexable', 'good', 'Yes', detail, null, 5));
      }
    }

    // Canonical (a canonical can also be set by an HTTP Link header)
    const headerCanonical = ctx.http && ctx.http.headers ? canonicalFromLinkHeader(ctx.http.headers.link, ctx.url) : '';
    if (!head && !headerCanonical) {
      out.push(naHead('canonical', 'Canonical URL'));
    } else if (!page.canonical.count && headerCanonical) {
      const detail = 'Tells search engines which URL is the preferred version of this page. Set here by an HTTP Link header.';
      out.push(ctx.url && !sameUrl(headerCanonical, ctx.url)
        ? makeCheck(G, 'canonical', 'Canonical URL', 'warning', 'Header points elsewhere', detail,
          `The Link header’s canonical points to ${headerCanonical}, so search engines will probably index that URL instead of this one.`, 2)
        : makeCheck(G, 'canonical', 'Canonical URL', 'good', 'Set by HTTP header', detail, null, 2));
    } else {
      const detail = 'Tells search engines which URL is the preferred version of this page, so duplicates consolidate.';
      if (!page.canonical.count) {
        out.push(makeCheck(G, 'canonical', 'Canonical URL', 'warning', 'Missing', detail,
          'Add a canonical link (<link rel="canonical" href="…">) pointing to the preferred URL of this page.', 2));
      } else if (page.canonical.count > 1) {
        out.push(makeCheck(G, 'canonical', 'Canonical URL', 'warning', `${page.canonical.count} tags`, detail,
          `The page has ${page.canonical.count} canonical links. Conflicting canonicals are usually ignored; keep one.`, 2));
      } else if (ctx.url && !sameUrl(page.canonical.href, ctx.url)) {
        out.push(makeCheck(G, 'canonical', 'Canonical URL', 'warning', 'Points elsewhere', detail,
          `The canonical link points to ${page.canonical.href}, so search engines will probably index that URL instead of this one. Fine if intended; otherwise point it at this page.`, 2));
      } else {
        out.push(makeCheck(G, 'canonical', 'Canonical URL', 'good', ctx.url ? 'Points to this page' : 'Present', detail, null, 2));
      }
    }

    // Language and mobile viewport
    if (!head) {
      out.push(naHead('lang', 'Language'));
      out.push(naHead('viewport', 'Mobile viewport'));
    } else {
      out.push(page.lang
        ? makeCheck(G, 'lang', 'Language', 'good', page.lang, 'The lang attribute on <html> tells browsers, screen readers and search engines the page’s language.', null, 1)
        : makeCheck(G, 'lang', 'Language', 'warning', 'Missing', 'The lang attribute on <html> tells browsers, screen readers and search engines the page’s language.',
          'Add a lang attribute to the <html> tag, e.g. <html lang="en">.', 1));
      out.push(page.viewport
        ? makeCheck(G, 'viewport', 'Mobile viewport', 'good', 'Present', 'A viewport meta tag lets the page scale properly on phones.', null, 2)
        : makeCheck(G, 'viewport', 'Mobile viewport', 'warning', 'Missing', 'A viewport meta tag lets the page scale properly on phones.',
          'Add <meta name="viewport" content="width=device-width, initial-scale=1"> so the page displays properly on phones.', 2));
    }

    // Images
    {
      const im = page.images;
      const detail = 'Images without an alt attribute. Informative images need descriptive alt text; decorative ones should use alt="".';
      if (!im.total) {
        out.push(makeCheck(G, 'alt', 'Image alt text', 'info', 'No images', detail, null, 0));
      } else if (!im.missingAlt) {
        out.push(makeCheck(G, 'alt', 'Image alt text', 'good', `All ${plural(im.total, 'image')} have alt`, detail, null, 2));
      } else {
        const share = im.missingAlt / im.total;
        out.push(makeCheck(G, 'alt', 'Image alt text', share > THRESHOLDS.altMissing ? 'poor' : 'warning',
          `${im.missingAlt} of ${im.total} missing`, detail,
          `${im.missingAlt} of ${plural(im.total, 'image')} have no alt attribute (e.g. ${im.missingExamples.join(', ')}). Describe informative images in alt text and use alt="" for decorative ones.`, 2));
      }
    }

    // Links in the main content
    {
      const l = page.links || { total: 0, internal: 0, external: 0, generic: [], empty: 0 };
      const detail = 'Links in the main content: vague link text (“click here”), links with no text, and whether the content links to other pages on the same site.';
      const value = `${l.internal} internal, ${l.external} external`;
      if (l.generic.length) {
        const examples = Array.from(new Set(l.generic.map((g) => g.toLowerCase()))).slice(0, 3).map((g) => `“${g}”`).join(', ');
        out.push(makeCheck(G, 'links', 'Links', 'warning', value, detail,
          `${plural(l.generic.length, 'link')} use${l.generic.length === 1 ? 's' : ''} vague text such as ${examples}. Descriptive link text tells readers and search engines what the linked page is about.`, 1));
      } else if (l.empty) {
        out.push(makeCheck(G, 'links', 'Links', 'warning', value, detail,
          `${plural(l.empty, 'link')} in the content ${l.empty === 1 ? 'has' : 'have'} no text or label. Add link text, or alt text to linked images.`, 1));
      } else if (!l.internal && ctx.contentWords > 300) {
        out.push(makeCheck(G, 'links', 'Links', 'warning', value, detail,
          'The main content doesn’t link to any other page on the same site. Linking to related pages helps readers and helps search engines discover them.', 1));
      } else {
        out.push(makeCheck(G, 'links', 'Links', 'good', value, detail, null, 1));
      }
    }

    // Structured data
    {
      const sc = page.schema;
      const detail = 'Schema.org markup (JSON-LD or microdata) can make a page eligible for rich results such as review stars or FAQs. It isn’t required.';
      if (sc.invalid) {
        out.push(makeCheck(G, 'schema', 'Structured data', 'warning', `${sc.invalid} invalid block${sc.invalid === 1 ? '' : 's'}`, detail,
          `${plural(sc.invalid, 'JSON-LD block')} contain${sc.invalid === 1 ? 's' : ''} invalid JSON and will be ignored by search engines. Validate it with a structured data testing tool.`, 1));
      } else if (sc.types.length) {
        out.push(makeCheck(G, 'schema', 'Structured data', 'good', sc.types.slice(0, 4).join(', '), detail, null, 1));
      } else {
        out.push(makeCheck(G, 'schema', 'Structured data', 'info', 'None found', detail, null, 0));
      }
    }

    // Social previews
    if (!head) {
      out.push(naHead('social', 'Social previews'));
    } else {
      const missing = ['title', 'description', 'image'].filter((k) => !page.og[k]).map((k) => `og:${k}`);
      const detail = 'Open Graph tags control the preview card when the page is shared on social media and in messaging apps.';
      out.push(missing.length
        ? makeCheck(G, 'social', 'Social previews', 'warning', missing.length === 3 ? 'No Open Graph tags' : `Missing ${missing.join(', ')}`, detail,
          `Add ${missing.join(', ')} so links to this page show a proper preview when shared.`, 1)
        : makeCheck(G, 'social', 'Social previews', 'good', 'Open Graph complete', detail, null, 1));
    }
    return out;
  }

  // --- Term placement -------------------------------------------------------
  const PLACEMENT_COLUMNS = [
    { id: 'title', label: 'Title' },
    { id: 'meta', label: 'Meta description' },
    { id: 'url', label: 'URL' },
    { id: 'h1', label: 'H1' },
    { id: 'subheadings', label: 'Subheadings' },
    { id: 'intro', label: 'First 100 words' },
    { id: 'alt', label: 'Image alt text' }
  ];
  const MATCH_RANK = { exact: 3, variant: 2, partial: 1, none: 0 };

  const stemCache = new Map();
  function stem(w) {
    let s = stemCache.get(w);
    if (s === undefined) {
      s = porter2(w);
      if (stemCache.size > 200000) stemCache.clear();
      stemCache.set(w, s);
    }
    return s;
  }

  const seqAt = (arr, i, seq) => {
    for (let k = 0; k < seq.length; k++) if (arr[i + k] !== seq[k]) return false;
    return true;
  };
  const seqIn = (arr, seq) => {
    for (let i = 0; i + seq.length <= arr.length; i++) if (seqAt(arr, i, seq)) return true;
    return false;
  };

  function termMatcher(term) {
    const toks = wordsOf(term).map(makeToken);
    if (!toks.length) return null;
    const exact = toks.map((t) => t.w);
    return {
      exact,
      stems: exact.map(stem),
      content: toks.filter((t) => !t.stop && !t.num).map((t) => stem(t.w))
    };
  }

  /** 'exact' | 'variant' (same stems, e.g. plural) | 'partial' (all words, not as a phrase) | 'none' */
  function matchText(m, text) {
    const words = wordsOf(text);
    if (!words.length) return 'none';
    if (seqIn(words, m.exact)) return 'exact';
    const stems = words.map(stem);
    if (seqIn(stems, m.stems)) return 'variant';
    if (m.content.length > 1) {
      const set = new Set(stems);
      if (m.content.every((s) => set.has(s))) return 'partial';
    }
    return 'none';
  }

  /** null/undefined → 'na' (not available); arrays take the best match; [] → 'na'. */
  function matchField(m, field) {
    if (field === null || field === undefined) return 'na';
    if (Array.isArray(field)) {
      if (!field.length) return 'na';
      let best = 'none';
      for (const f of field) {
        const r = matchText(m, f);
        if (MATCH_RANK[r] > MATCH_RANK[best]) best = r;
        if (best === 'exact') break;
      }
      return best;
    }
    return matchText(m, field);
  }

  function placementFields(source, blocks) {
    const page = source.page || null;
    const head = !!(page && page.headAvailable);
    const headings = blocks.filter((b) => b.type === 'heading');
    const intro = [];
    for (const b of blocks) {
      if (b.type !== 'para' && b.type !== 'list') continue;
      for (const w of wordsOf(b.text)) {
        intro.push(w);
        if (intro.length >= 100) break;
      }
      if (intro.length >= 100) break;
    }
    let url = null;
    const u = source.url ? safeUrl(source.url) : null;
    if (u) {
      let path = u.pathname;
      try {
        path = decodeURIComponent(path);
      } catch (e) {
        // keep the raw path
      }
      url = path.replace(/[/_\-.+~]+/g, ' ').trim();
    }
    const h1Blocks = headings.filter((h) => h.level === 1).map((h) => h.text);
    let h1 = null;
    if (page) h1 = page.h1.length ? page.h1 : '';
    else if (h1Blocks.length) h1 = h1Blocks;
    let alt = null;
    if (page && page.images.total) alt = page.images.alts.length ? page.images.alts : '';
    return {
      title: head ? page.title.text : source.title || null,
      meta: head ? page.metaDescription.text : null,
      url,
      h1,
      subheadings: headings.filter((h) => h.level !== 1).map((h) => h.text),
      intro: intro.length ? intro.join(' ') : null,
      alt
    };
  }

  /** Tokenise placement fields once so many terms can be matched cheaply. */
  function prepareFields(fields) {
    const prep = {};
    for (const c of PLACEMENT_COLUMNS) {
      const f = fields[c.id];
      if (f === null || f === undefined) {
        prep[c.id] = null;
        continue;
      }
      const items = Array.isArray(f) ? f : [f];
      prep[c.id] = items.map((text) => {
        const words = wordsOf(text);
        return { words, stems: words.map(stem) };
      });
    }
    return prep;
  }

  /** Field ids where the term appears as an exact or variant match. */
  function placesFor(term, prepared) {
    const m = termMatcher(term);
    if (!m) return [];
    const out = [];
    for (const c of PLACEMENT_COLUMNS) {
      const items = prepared[c.id];
      if (items && items.some((it) => seqIn(it.words, m.exact) || seqIn(it.stems, m.stems))) out.push(c.id);
    }
    return out;
  }

  /**
   * Suppress phrases that are mostly just part of a longer phrase, e.g. "learning model"
   * when "machine learning model" accounts for 80%+ of its uses.
   * candidates: [{ key, count, n }]; trigramCounts: TermCounter of 3-word phrases.
   */
  function withoutSubsumed(candidates, trigramCounts) {
    const containing = new Map();
    trigramCounts.counts.forEach((count, key) => {
      if (count < 2) return;
      const parts = key.split(' ');
      for (const sub of [`${parts[0]} ${parts[1]}`, `${parts[1]} ${parts[2]}`]) {
        if ((containing.get(sub) || 0) < count) containing.set(sub, count);
      }
    });
    return candidates.filter((c) => c.n !== 2 || (containing.get(c.key) || 0) < 0.8 * c.count);
  }

  const SPREAD_BINS = 40;

  /** Where each listed term occurs across the text: binned counts, first use and decile coverage. */
  function attachSpread(lists, sentences, totalWords) {
    const lookup = new Map();
    const lengths = new Set();
    const phraseStarts = new Set();
    for (const list of lists) {
      for (const term of list) {
        if (!lookup.has(term.key)) lookup.set(term.key, { bins: new Array(SPREAD_BINS).fill(0), first: -1, deciles: new Set() });
        const parts = term.key.split(' ');
        lengths.add(parts.length);
        if (parts.length > 1) phraseStarts.add(parts[0]);
      }
    }
    let pos = 0;
    for (const s of sentences) {
      const keys = s.keys;
      for (const n of lengths) {
        for (let i = 0; i + n <= keys.length; i++) {
          let key = keys[i];
          if (key === null) continue;
          if (n > 1) {
            if (!phraseStarts.has(key) || keys[i + 1] === null || (n === 3 && keys[i + 2] === null)) continue;
            key = n === 2 ? `${key} ${keys[i + 1]}` : `${key} ${keys[i + 1]} ${keys[i + 2]}`;
          }
          const acc = lookup.get(key);
          if (!acc) continue;
          const at = (pos + i) / totalWords;
          acc.bins[Math.min(SPREAD_BINS - 1, Math.floor(at * SPREAD_BINS))] += 1;
          acc.deciles.add(Math.min(9, Math.floor(at * 10)));
          if (acc.first < 0) acc.first = at;
        }
      }
      pos += keys.length;
    }
    for (const list of lists) {
      for (const term of list) {
        const acc = lookup.get(term.key);
        term.spread = { bins: acc.bins, first: Math.round(Math.max(0, acc.first) * 100), coverage: acc.deciles.size };
      }
    }
  }

  /**
   * Group graph nodes into topics by weighted label propagation over the
   * co-occurrence links. Deterministic. Returns a cluster index per node
   * (0 = largest cluster), or -1 for nodes with no links.
   */
  function clusterNodes(count, edges) {
    const adj = Array.from({ length: count }, () => []);
    for (const [a, b, w] of edges) {
      adj[a].push([b, w]);
      adj[b].push([a, w]);
    }
    const label = Array.from({ length: count }, (_, i) => i);
    for (let iter = 0; iter < 25; iter++) {
      let changed = false;
      for (let i = 0; i < count; i++) {
        if (!adj[i].length) continue;
        const score = new Map();
        for (const [j, w] of adj[i]) score.set(label[j], (score.get(label[j]) || 0) + w);
        let best = label[i];
        let bestWeight = score.get(label[i]) || 0;
        score.forEach((w, l) => {
          if (w > bestWeight || (w === bestWeight && l < best)) {
            best = l;
            bestWeight = w;
          }
        });
        if (best !== label[i]) {
          label[i] = best;
          changed = true;
        }
      }
      if (!changed) break;
    }
    const members = new Map();
    label.forEach((l, i) => {
      if (!adj[i].length) return;
      if (!members.has(l)) members.set(l, []);
      members.get(l).push(i);
    });
    const ordered = Array.from(members.values())
      .filter((m) => m.length > 1)
      .sort((a, b) => b.length - a.length || a[0] - b[0]);
    const out = new Array(count).fill(-1);
    ordered.forEach((m, ci) => m.forEach((i) => {
      out[i] = ci;
    }));
    return out;
  }

  function buildPlacement(fields, terms, target) {
    const rows = [];
    const seen = new Set();
    const addRow = (term, isTarget) => {
      const m = termMatcher(term);
      if (!m || seen.has(m.exact.join(' '))) return;
      seen.add(m.exact.join(' '));
      const cells = {};
      for (const c of PLACEMENT_COLUMNS) cells[c.id] = matchField(m, fields[c.id]);
      rows.push({ term, isTarget, cells });
    };
    if (target) addRow(target, true);
    for (const t of terms) {
      if (rows.length >= (target ? 6 : 5)) break;
      addRow(t.word, false);
    }
    return { columns: PLACEMENT_COLUMNS, rows };
  }

  // --- Target keyword -------------------------------------------------------
  const INTENT_EXPECTATION = {
    transactional: 'to be able to buy, book or sign up',
    commercial: 'comparisons, reviews or recommendations',
    navigational: 'a specific site or page',
    informational: 'an explanation or guide'
  };

  /** ctx: { sentences, totalWords, fields, pageIntent, topWord } */
  function analyseTarget(target, ctx) {
    const m = termMatcher(target);
    if (!m) return null;
    const n = m.exact.length;
    let exact = 0;
    let variant = 0;
    const forms = new Map();
    for (const s of ctx.sentences) {
      if (s.toks.length < n) continue;
      const ws = s.toks.map((t) => t.w);
      const ss = ws.map(stem);
      for (let i = 0; i + n <= ws.length; i++) {
        if (!seqAt(ss, i, m.stems)) continue;
        if (seqAt(ws, i, m.exact)) {
          exact += 1;
        } else {
          variant += 1;
          const f = ws.slice(i, i + n).join(' ');
          forms.set(f, (forms.get(f) || 0) + 1);
        }
      }
    }
    const uses = exact + variant;
    const density = (uses / ctx.totalWords) * 100;
    const placements = {};
    for (const c of PLACEMENT_COLUMNS) placements[c.id] = matchField(m, ctx.fields[c.id]);
    const intentInfo = classifySearchIntent(target);

    const G = 'target';
    const q = quote(target, 50);
    const f = ctx.fields;
    const checks = [];
    const pageElementMissing = { title: f.title === '', meta: f.meta === '', h1: f.h1 === '' };
    const place = (id, label, weight, o) => {
      const r = placements[id];
      if (r === 'na') return makeCheck(G, id, label, 'na', 'Not available', o.na, null, 0);
      if (pageElementMissing[id]) {
        return makeCheck(G, id, label, 'info', 'Page has none', `${o.detail} The page doesn’t have one yet; see the on-page checks.`, null, 0);
      }
      if (r === 'exact' || r === 'variant') return makeCheck(G, id, label, 'good', r === 'exact' ? 'Exact match' : 'Variant', o.detail, null, weight);
      if (r === 'partial') {
        return makeCheck(G, id, label, 'warning', 'Words present, not as a phrase', o.detail,
          `The ${label.toLowerCase()} contains the words of ${q} but not the phrase. Consider using it as written.`, weight);
      }
      return makeCheck(G, id, label, o.noneStatus || 'poor', 'Missing', o.detail, o.noneRec, weight);
    };
    checks.push(place('title', 'Title', 4, {
      detail: 'The title tag is the strongest on-page signal of what a page is about.',
      na: 'No title is available for this source.',
      noneRec: `Add ${q} to the title tag${f.title ? ` (currently ${quote(f.title, 60)})` : ''}, ideally near the start.`
    }));
    checks.push(place('h1', 'H1', 3, {
      detail: 'The main heading readers see first.',
      na: 'No H1 is available for this source.',
      noneRec: `Use ${q} in the H1${Array.isArray(f.h1) && f.h1.length ? ` (currently ${quote(f.h1[0], 60)})` : ''}.`
    }));
    checks.push(place('intro', 'First 100 words', 2, {
      detail: 'Mentioning the topic early confirms to readers that they’re in the right place.',
      na: 'No paragraph text found.',
      noneStatus: 'warning',
      noneRec: `${q} doesn’t appear in the first 100 words. Mention it early so readers know they’re in the right place.`
    }));
    checks.push(place('meta', 'Meta description', 2, {
      detail: 'Search engines bold words that match the search in the snippet, which helps it stand out.',
      na: 'The meta description isn’t available for this source.',
      noneStatus: 'warning',
      noneRec: `Include ${q} in the meta description; words matching the search are shown in bold in results.`
    }));
    checks.push(place('url', 'URL', 1, {
      detail: 'Descriptive URLs help a little with relevance and click-through.',
      na: 'No URL for pasted content.',
      noneStatus: 'warning',
      noneRec: `${q} isn’t in the URL. Descriptive URLs help a little, but only change an existing URL if you redirect the old one.`
    }));
    checks.push(place('subheadings', 'Subheadings', 1, {
      detail: 'Using the keyword or a close variant in a subheading reinforces the page’s structure.',
      na: 'The content has no subheadings.',
      noneStatus: 'warning',
      noneRec: `None of the ${plural((f.subheadings || []).length, 'subheading')} mention ${q}. Using it, or a close variant, in one helps signal the page’s structure.`
    }));
    checks.push(place('alt', 'Image alt text', 1, {
      detail: 'Alt text describes images; it should mention the keyword only where the image actually shows it.',
      na: 'No images on the page.',
      noneStatus: 'warning',
      noneRec: `No image alt text mentions ${q}. Where an image genuinely shows it, say so in the alt text.`
    }));

    const variantList = Array.from(forms.entries()).sort((a, b) => b[1] - a[1]).map(([form]) => form);
    const usesDetail = 'Exact and variant uses (e.g. singular or plural forms) in the main content.';
    if (uses >= 2) {
      checks.push(makeCheck(G, 'body', 'Use in content', 'good', plural(uses, 'use'), usesDetail, null, 3));
    } else if (uses === 1) {
      checks.push(makeCheck(G, 'body', 'Use in content', 'warning', '1 use', usesDetail,
        `${q} appears only once in the content. Use it and natural variants where relevant so the topic is clear.`, 3));
    } else {
      checks.push(makeCheck(G, 'body', 'Use in content', 'poor', 'Not used', usesDetail,
        `${q} doesn’t appear in the main content. If this is the page’s topic, use it where it fits naturally.`, 3));
    }
    const sameAsTopWord = m.exact.length === 1 && m.exact[0] === ctx.topWord;
    checks.push(uses && !sameAsTopWord
      ? makeCheck(G, 'density', 'Keyword repetition', stuffingStatus(density), pct1(density),
        'Share of all words taken by the keyword. Not a ranking factor; this only flags unusually heavy repetition.',
        `${q} makes up ${pct1(density)} of all words, which is unusually high. Vary the wording where it reads naturally.`, 2)
      : makeCheck(G, 'density', 'Keyword repetition', sameAsTopWord ? 'info' : 'na', sameAsTopWord ? pct1(density) : '—',
        sameAsTopWord ? 'This is also the page’s most repeated word; see Keyword repetition in the content checks.' : 'Share of all words taken by the keyword.', null, 0));

    const pageIntent = ctx.pageIntent;
    const intentDetail = 'Compares the kind of search the keyword suggests with what the page offers.';
    if (!intentInfo.signals.length || pageIntent.intent === 'unclear') {
      checks.push(makeCheck(G, 'intent', 'Search intent match', 'info', 'No clear signal in the keyword', intentDetail, null, 0));
    } else if (intentInfo.intent === pageIntent.intent) {
      checks.push(makeCheck(G, 'intent', 'Search intent match', 'good', `Both ${intentInfo.intent}`, intentDetail, null, 1));
    } else {
      checks.push(makeCheck(G, 'intent', 'Search intent match', 'warning', `${intentInfo.intent} keyword, ${pageIntent.intent} page`, intentDetail,
        `${q} suggests a ${intentInfo.intent} search (“${intentInfo.signals[0]}”), but the page reads as ${pageIntent.intent}. People searching for it probably expect ${INTENT_EXPECTATION[intentInfo.intent]}.`, 1));
    }

    return {
      term: target,
      uses,
      exact,
      variant,
      variants: variantList,
      density,
      intent: intentInfo.signals.length ? intentInfo.intent : null,
      intentSignals: intentInfo.signals,
      placements,
      checks
    };
  }

  function groupScore(checks) {
    let weight = 0;
    let total = 0;
    for (const c of checks) {
      const pts = STATUS_POINTS[c.status];
      if (pts === undefined || !c.weight) continue;
      weight += c.weight;
      total += c.weight * pts;
    }
    return weight ? Math.round(total / weight) : null;
  }

  /** groups: { content: checks, onPage: checks | null, target: checks | null } */
  function buildScore(groups) {
    const out = { overall: 0, groups: {}, recommendations: [] };
    let weightSum = 0;
    let scoreSum = 0;
    for (const name of Object.keys(GROUP_WEIGHTS)) {
      const checks = groups[name];
      if (!checks) {
        out.groups[name] = null;
        continue;
      }
      const score = groupScore(checks);
      out.groups[name] = { score, checks };
      if (score !== null) {
        weightSum += GROUP_WEIGHTS[name];
        scoreSum += GROUP_WEIGHTS[name] * score;
      }
    }
    out.overall = weightSum ? Math.round(scoreSum / weightSum) : 0;
    const actionable = [];
    for (const g of Object.values(out.groups)) {
      if (g) g.checks.forEach((c) => c.recommendation && actionable.push(c));
    }
    actionable.sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || b.weight - a.weight);
    out.recommendations = actionable.slice(0, 8).map((c) => ({ group: c.group, checkId: c.id, status: c.status, text: c.recommendation }));
    return out;
  }

  function serpPreview(source, blocks) {
    const page = source.page;
    const head = !!(page && page.headAvailable);
    const firstPara = blocks.find((b) => b.type === 'para' && b.text.length > 40);
    let displayUrl = '';
    const u = source.url ? safeUrl(source.url) : null;
    if (u) {
      const parts = u.pathname.split('/').filter(Boolean).map((p) => {
        try {
          return decodeURIComponent(p);
        } catch (e) {
          return p;
        }
      });
      displayUrl = [u.hostname].concat(parts).join(' › ');
    }
    return {
      title: head ? page.title.text : source.title || '',
      description: head ? page.metaDescription.text : '',
      fallbackSnippet: firstPara ? firstPara.text.slice(0, 200) : '',
      displayUrl,
      headAvailable: head
    };
  }

  // ---------------------------------------------------------------------------
  // 9. Main analysis
  // ---------------------------------------------------------------------------
  function normaliseOptions(opts = {}) {
    const clamp = (v, lo, hi, dflt) => {
      const n = Number.parseInt(v, 10);
      return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
    };
    return {
      removeStopwords: opts.removeStopwords !== false,
      stemWords: !!opts.stemWords,
      maxKeywords: clamp(opts.maxKeywords, 5, 100, 20),
      minWordLength: clamp(opts.minWordLength, 1, 10, 2),
      minPhraseWords: clamp(opts.minPhraseWords, 1, 3, 1),
      target: collapse(opts.target || '').slice(0, 100)
    };
  }

  /**
   * Counts terms by key and remembers which surface forms produced each key.
   * Allocation-light: plain counts, plus a per-key Map only when one key has
   * been produced by two different surface forms (i.e. when stemming).
   * Insertion order equals first occurrence, so a stable sort by count breaks
   * ties by position in the text.
   */
  class TermCounter {
    constructor() {
      this.counts = new Map();
      this.firstSurface = new Map();
      this.surfaces = new Map();
    }

    add(key, surface) {
      const c = this.counts.get(key);
      if (c === undefined) {
        this.counts.set(key, 1);
        if (surface !== key) this.firstSurface.set(key, surface);
        return;
      }
      this.counts.set(key, c + 1);
      const m = this.surfaces.get(key);
      if (m) {
        m.set(surface, (m.get(surface) || 0) + 1);
        return;
      }
      const known = this.firstSurface.has(key) ? this.firstSurface.get(key) : key;
      if (surface !== known) this.surfaces.set(key, new Map([[known, c], [surface, 1]]));
    }

    count(key) {
      return this.counts.get(key) || 0;
    }

    forms(key) {
      const m = this.surfaces.get(key);
      if (!m) return [this.firstSurface.has(key) ? this.firstSurface.get(key) : key];
      return Array.from(m.entries())
        .sort((a, b) => b[1] - a[1])
        .map(([form]) => form);
    }

    /** [key, count] pairs with count >= minCount, most frequent first. */
    ranked(minCount = 1) {
      const out = [];
      this.counts.forEach((n, key) => {
        if (n >= minCount) out.push([key, n]);
      });
      return out.sort((a, b) => b[1] - a[1]);
    }
  }

  const countInto = (map, key) => map.set(key, (map.get(key) || 0) + 1);

  /** Dunning's log-likelihood (G²) for a 2×2 contingency table. */
  function logLikelihood(a, b, c, d) {
    const n = a + b + c + d;
    const term = (o, e) => (o > 0 && e > 0 ? o * Math.log(o / e) : 0);
    return 2 * (
      term(a, ((a + b) * (a + c)) / n) +
      term(b, ((a + b) * (b + d)) / n) +
      term(c, ((c + d) * (a + c)) / n) +
      term(d, ((c + d) * (b + d)) / n)
    );
  }

  /** Keep each node's strongest links so the graph stays readable. */
  function pruneEdges(counts) {
    const edges = Array.from(counts.entries())
      .map(([code, w]) => [Math.floor(code / 100), code % 100, w])
      .sort((x, y) => y[2] - x[2] || x[0] - y[0] || x[1] - y[1]);
    const minWeight = edges.some((e) => e[2] >= 2) ? 2 : 1;
    const degree = new Map();
    const kept = [];
    for (const e of edges) {
      if (e[2] < minWeight) continue;
      const da = degree.get(e[0]) || 0;
      const db = degree.get(e[1]) || 0;
      if (da >= 4 && db >= 4) continue;
      degree.set(e[0], da + 1);
      degree.set(e[1], db + 1);
      kept.push(e);
    }
    return kept;
  }

  /**
   * Sentence co-occurrence between the terms shown in each graph.
   * Returns { name: [[i, j, weight], ...] } with i/j indexing each list.
   */
  function buildRelations(lists, sentences) {
    const names = Object.keys(lists);
    const lookup = new Map(); // key -> [[listIndex, nodeIndex], ...]
    const lengths = new Set();
    const phraseStarts = new Set();
    names.forEach((name, li) => {
      lists[name].slice(0, GRAPH_NODE_LIMIT).forEach((term, ni) => {
        if (!lookup.has(term.key)) lookup.set(term.key, []);
        lookup.get(term.key).push([li, ni]);
        const parts = term.key.split(' ');
        lengths.add(parts.length);
        if (parts.length > 1) phraseStarts.add(parts[0]);
      });
    });
    const counts = names.map(() => new Map());
    for (const s of sentences) {
      const present = names.map(() => new Set());
      const keys = s.keys;
      for (const n of lengths) {
        for (let i = 0; i + n <= keys.length; i++) {
          let key = keys[i];
          if (key === null) continue;
          if (n > 1) {
            if (!phraseStarts.has(key) || keys[i + 1] === null || (n === 3 && keys[i + 2] === null)) continue;
            key = n === 2 ? `${key} ${keys[i + 1]}` : `${key} ${keys[i + 1]} ${keys[i + 2]}`;
          }
          const hits = lookup.get(key);
          if (hits) for (const [li, ni] of hits) present[li].add(ni);
        }
      }
      present.forEach((set, li) => {
        if (set.size < 2) return;
        const ids = Array.from(set).sort((a, b) => a - b);
        for (let a = 0; a < ids.length; a++) {
          for (let b = a + 1; b < ids.length; b++) countInto(counts[li], ids[a] * 100 + ids[b]);
        }
      });
    }
    const out = {};
    names.forEach((name, li) => {
      out[name] = pruneEdges(counts[li]);
    });
    return out;
  }

  /**
   * Analyse a source ({ blocks, label, title, url, page }) with options.
   * Scored metrics are computed on a canonical token stream that does not
   * depend on the display options (stop words, stemming, list sizes).
   */
  function analyse(source, opts) {
    const options = normaliseOptions(opts);
    const blocks = (source && source.blocks) || [];
    const charCount = blocks.reduce((n, b) => n + b.text.length, 0);
    if (charCount < 200) {
      throw new Error(`Not enough text to analyse (${charCount} characters found). Check that the page has readable body text, or paste the article into Text mode.`);
    }

    const { removeStopwords, stemWords, minWordLength, minPhraseWords, maxKeywords, target } = options;
    const keyOf = stemWords ? stem : (w) => w;
    const displayEdge = (t) => !t.num && !t.stop && t.len >= minWordLength;
    const canonEdge = (t) => !t.num && !t.stop && t.len >= CANONICAL_MIN_WORD_LENGTH;

    // Sentences (block boundaries are hard boundaries)
    const sentences = [];
    for (const b of blocks) {
      const blockWords = b.text.split(' ').length;
      const prose = b.type === 'para' || (b.type === 'list' && blockWords >= 5);
      for (const text of splitSentences(b.text)) {
        const toks = wordsOf(text).map(makeToken);
        if (!toks.length) continue;
        sentences.push({ text, toks, prose, keys: toks.map((t) => (t.num ? null : keyOf(t.w))) });
      }
    }

    if (source && typeof source === 'object') sentenceCache.set(source, sentences);

    let totalWords = 0;
    let lettersTotal = 0;
    let letterTokens = 0;
    const allWords = new Set();
    const canonUni = new Map(); // content word -> count (always unstemmed)
    const canonSeq = []; // content words in order, for word variety
    const uni = new TermCounter();
    const ngrams = { 2: new TermCounter(), 3: new TermCounter() };
    const shareCanonPhrases = !stemWords && minWordLength === CANONICAL_MIN_WORD_LENGTH;
    const canonPhrases = shareCanonPhrases ? null : new Map();

    for (const s of sentences) {
      const { toks, keys } = s;
      s.content = [];
      for (let i = 0; i < toks.length; i++) {
        const t = toks[i];
        totalWords += 1;
        allWords.add(t.w);
        if (!t.num) {
          lettersTotal += t.len;
          letterTokens += 1;
        }
        if (canonEdge(t)) {
          countInto(canonUni, t.w);
          canonSeq.push(t.w);
        }
        if (!t.num && t.len >= minWordLength && (!removeStopwords || !t.stop)) uni.add(keys[i], t.w);
        if (displayEdge(t)) s.content.push(i);
      }
      for (let i = 0; i + 1 < toks.length; i++) {
        const a = toks[i];
        const b = toks[i + 1];
        const aDisplay = displayEdge(a);
        if (aDisplay && displayEdge(b)) ngrams[2].add(`${keys[i]} ${keys[i + 1]}`, `${a.w} ${b.w}`);
        if (canonPhrases && canonEdge(a) && canonEdge(b)) countInto(canonPhrases, `${a.w} ${b.w}`);
        // Trigram: the inner word may be a stop word, but not a number
        if (i + 2 < toks.length && !b.num) {
          const c = toks[i + 2];
          if (aDisplay && displayEdge(c)) {
            ngrams[3].add(`${keys[i]} ${keys[i + 1]} ${keys[i + 2]}`, `${a.w} ${b.w} ${c.w}`);
          }
          if (canonPhrases && canonEdge(a) && canonEdge(c)) countInto(canonPhrases, `${a.w} ${b.w} ${c.w}`);
        }
      }
    }

    let contentWords = 0;
    canonUni.forEach((n) => {
      contentWords += n;
    });
    if (contentWords < 10) {
      throw new Error(`Not enough meaningful words to analyse (${contentWords} found). Try a longer page or passage.`);
    }

    const toTerm = (key, freq, counter, withMetrics) => {
      const forms = counter.forms(key);
      const word = forms[0];
      const intentInfo = classifySearchIntent(word);
      const term = { word, key, freq, intent: null };
      if (intentInfo.signals.length) {
        term.intent = intentInfo.intent;
        term.intentSignals = intentInfo.signals;
      }
      if (forms.length > 1) term.forms = forms;
      if (withMetrics) {
        term.density = (freq / totalWords) * 100;
        const idf = idfOf(word);
        term.tfidf = idf === null ? null : (freq / totalWords) * idf;
      }
      return term;
    };

    // Primary terms
    let highFrequencyKeywords;
    if (minPhraseWords <= 1) {
      highFrequencyKeywords = uni.ranked().slice(0, maxKeywords).map(([key, n]) => toTerm(key, n, uni, true));
    } else {
      const merged = [];
      for (let n = minPhraseWords; n <= 3; n++) {
        ngrams[n].ranked().forEach(([key, count], rank) => merged.push({ key, count, n, rank }));
      }
      highFrequencyKeywords = withoutSubsumed(merged, ngrams[3])
        .sort((x, y) => y.count - x.count || x.n - y.n || x.rank - y.rank)
        .slice(0, maxKeywords)
        .map((m) => toTerm(m.key, m.count, ngrams[m.n], true));
    }

    // Key phrases (repeated multi-word phrases only)
    const phraseCandidates = [];
    for (let n = Math.max(2, minPhraseWords); n <= 3; n++) {
      ngrams[n].ranked(2).forEach(([key, count], rank) => phraseCandidates.push({ key, count, n, rank }));
    }
    const keyPhrases = withoutSubsumed(phraseCandidates, ngrams[3])
      .sort((x, y) => y.count - x.count || x.n - y.n || x.rank - y.rank)
      .slice(0, Math.floor(maxKeywords / 2))
      .map((m) => toTerm(m.key, m.count, ngrams[m.n], true));

    // Related terms: content words found near the top keywords (±5 words, same sentence)
    // more often than chance, ranked by log-likelihood rather than raw count.
    const seeds = new Set();
    for (const t of highFrequencyKeywords.slice(0, 15)) {
      const wordParts = t.word.split(' ');
      t.key.split(' ').forEach((k, i) => {
        if (!STOP_WORDS.has(wordParts[i])) seeds.add(k);
      });
    }
    const near = new Map();
    const totals = new Map();
    const nearForms = new TermCounter();
    let positions = 0;
    let windowPositions = 0;
    for (const s of sentences) {
      const idx = s.content;
      const inWindow = new Uint8Array(idx.length);
      for (let i = 0; i < idx.length; i++) {
        if (!seeds.has(s.keys[idx[i]])) continue;
        const hi = Math.min(idx.length - 1, i + LATENT_WINDOW);
        for (let j = Math.max(0, i - LATENT_WINDOW); j <= hi; j++) inWindow[j] = 1;
      }
      for (let j = 0; j < idx.length; j++) {
        const key = s.keys[idx[j]];
        if (seeds.has(key)) continue;
        positions += 1;
        countInto(totals, key);
        if (inWindow[j]) {
          windowPositions += 1;
          countInto(near, key);
          nearForms.add(key, s.toks[idx[j]].w);
        }
      }
    }
    const related = [];
    if (windowPositions > 0 && windowPositions < positions) {
      near.forEach((a, key) => {
        if (a < 2) return;
        const f = totals.get(key);
        const expected = (windowPositions * f) / positions;
        if (a <= expected) return;
        const g2 = logLikelihood(a, windowPositions - a, f - a, positions - windowPositions - (f - a));
        related.push({ key, a, f, g2, lift: a / expected });
      });
    }
    const relatedTerms = related
      .sort((x, y) => y.g2 - x.g2 || y.a - x.a)
      .slice(0, 20)
      .map((r) => {
        const term = toTerm(r.key, r.a, uni.count(r.key) ? uni : nearForms, false);
        term.lift = Math.round(r.lift * 10) / 10;
        term.total = r.f;
        return term;
      });

    // Canonical metrics (independent of display options)
    const reading = analyzeReadingLevel(sentences);
    const topContent = Array.from(canonUni.entries()).sort((a, b) => b[1] - a[1]);
    const topWord = topContent.length ? topContent[0][0] : '';
    const topDensity = topContent.length ? (topContent[0][1] / totalWords) * 100 : 0;
    let repeatedPhrases = 0;
    if (canonPhrases) {
      canonPhrases.forEach((n) => {
        if (n >= 2) repeatedPhrases += 1;
      });
    } else {
      repeatedPhrases = ngrams[2].ranked(2).length + ngrams[3].ranked(2).length;
    }
    const mattr = movingTTR(canonSeq, 50);

    const stats = {
      wordsProcessed: totalWords,
      uniqueWords: allWords.size,
      contentWords,
      uniqueContentWords: canonUni.size,
      repeatedPhrases,
      extractionTime: 0,
      readingScore: reading.score,
      readingLevel: reading.level,
      gradeLevel: reading.grade,
      avgSentenceLength: reading.avgSentenceLength,
      longSentences: reading.longSentences,
      wordVariety: Math.round(mattr * 1000) / 1000,
      avgWordLength: letterTokens ? lettersTotal / letterTokens : 0,
      sentenceCount: reading.sentences,
      readingMinutes: Math.round((totalWords / READING_WPM) * 10) / 10,
      pageWords: source && source.page ? source.page.pageWords : null
    };

    const page = (source && source.page) || null;
    const url = (source && source.url) || null;
    const pageIntent = classifyPageIntent({
      page,
      blocks,
      url,
      title: page && page.headAvailable ? page.title.text : (source && source.title) || '',
      contentWords: totalWords,
      text: blocks.map((b) => b.text).join('\n')
    });

    const fields = placementFields(source || {}, blocks);
    const targetResult = target ? analyseTarget(target, { sentences, totalWords, fields, pageIntent, topWord }) : null;
    const contentGroup = contentChecks({
      reading,
      words: totalWords,
      mattr,
      topWord,
      topDensity,
      topWords: topContent.slice(0, 3).map(([w]) => w)
    });
    const http = (source && source.http) || null;
    const onPageGroup = page ? onPageChecks(page, { blocks, contentWords: totalWords, url, target, http }) : null;
    const score = buildScore({
      content: contentGroup,
      onPage: onPageGroup,
      target: targetResult ? targetResult.checks : null
    });

    const prepared = prepareFields(fields);
    for (const t of highFrequencyKeywords.concat(keyPhrases)) t.places = placesFor(t.word, prepared);
    attachSpread([highFrequencyKeywords, keyPhrases, relatedTerms], sentences, totalWords);
    const relations = buildRelations(
      { frequency: highFrequencyKeywords, phrase: keyPhrases, related: relatedTerms },
      sentences
    );
    const entities = extractEntities(sentences, totalWords);
    relations.entities = entityRelations(entities);
    const clusters = {};
    for (const [name, list] of [['frequency', highFrequencyKeywords], ['phrase', keyPhrases], ['related', relatedTerms], ['entities', entities]]) {
      clusters[name] = clusterNodes(Math.min(list.length, GRAPH_NODE_LIMIT), relations[name]);
    }

    return {
      url: (source && source.label) || 'Pasted Text',
      title: (source && source.title) || '',
      via: (source && source.via) || null,
      timestamp: new Date().toISOString(),
      options,
      stats,
      score,
      pageIntent,
      onPage: page
        ? {
          headAvailable: page.headAvailable,
          serp: serpPreview(source, blocks),
          outline: blocks.filter((b) => b.type === 'heading' && b.level > 0).map((b) => ({ level: b.level, text: b.text })),
          schemaTypes: page.schema.types,
          images: { total: page.images.total, missingAlt: page.images.missingAlt },
          links: page.links,
          pageWords: page.pageWords
        }
        : null,
      placement: page || targetResult ? buildPlacement(fields, highFrequencyKeywords, targetResult ? target : '') : null,
      target: targetResult,
      highFrequencyKeywords,
      keyPhrases,
      relatedTerms,
      entities: entities.map(({ sentences: _s, ...e }) => e),
      http: http
        ? {
          status: http.status,
          statusText: http.statusText || '',
          requestedUrl: http.requestedUrl || null,
          finalUrl: http.finalUrl,
          redirects: http.redirects || [],
          headers: http.headers || {},
          timing: http.timing || {},
          bytes: http.bytes || 0,
          transferBytes: http.transferBytes || 0,
          truncated: !!http.truncated
        }
        : null,
      relations,
      clusters
    };
  }

  // ---------------------------------------------------------------------------
  // 11. Named entities (heuristic, zero-dependency)
  // ---------------------------------------------------------------------------
  /*
   * Finds capitalised names in prose (headings and table cells are skipped
   * because they're often title-cased), then guesses a type from the wording
   * around them. The types are labelled as guesses in the UI.
   */
  const ENTITY_CONNECTORS = new Set(['of', 'the', 'de', 'da', 'du', 'van', 'von', 'der', 'del', 'la', 'le', 'di']);
  const HONORIFICS = new Set([
    'mr', 'mrs', 'ms', 'miss', 'dr', 'prof', 'professor', 'sir', 'dame', 'lord', 'lady', 'president', 'king',
    'queen', 'prince', 'princess', 'pope', 'rev', 'reverend', 'senator', 'governor', 'mayor', 'chancellor',
    'minister', 'judge', 'captain', 'general', 'saint'
  ]);
  const ORG_SUFFIXES = new Set([
    'inc', 'ltd', 'llc', 'plc', 'corp', 'corporation', 'company', 'co', 'group', 'university', 'college', 'school',
    'institute', 'institution', 'association', 'foundation', 'society', 'council', 'agency', 'ministry',
    'department', 'committee', 'commission', 'bank', 'museum', 'hospital', 'trust', 'labs', 'laboratory',
    'laboratories', 'press', 'network', 'federation', 'union', 'party', 'club', 'fc', 'gmbh', 'ag', 'academy',
    'authority', 'board', 'office', 'service', 'services', 'systems', 'technologies', 'partners', 'consortium',
    'organisation', 'organization', 'times', 'post', 'journal', 'review', 'magazine', 'news'
  ]);
  const PLACE_SUFFIXES = new Set([
    'city', 'county', 'river', 'mountain', 'mountains', 'street', 'road', 'avenue', 'lake', 'island', 'islands',
    'kingdom', 'republic', 'valley', 'bay', 'sea', 'ocean', 'province', 'state', 'states', 'region', 'park',
    'square', 'bridge', 'district', 'borough', 'village', 'town', 'coast', 'desert', 'forest', 'peninsula', 'gulf',
    'strait', 'canal', 'airport', 'station', 'hills', 'falls', 'heights', 'shire'
  ]);
  const LOCATIVES = new Set(['in', 'at', 'from', 'near', 'across', 'throughout', 'around', 'into', 'within', 'outside', 'towards']);
  const SPEECH_VERBS = new Set([
    'said', 'says', 'told', 'wrote', 'writes', 'argued', 'argues', 'founded', 'proposed', 'invented', 'described',
    'noted', 'explained', 'believed', 'claimed', 'suggested', 'developed', 'published', 'introduced', 'coined',
    'predicted', 'designed', 'discovered'
  ]);
  const NOT_ENTITIES = new Set([
    'january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november',
    'december', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday', 'i', 'ok', 'yes',
    'however', 'although', 'therefore', 'meanwhile', 'today', 'yesterday', 'tomorrow'
  ]);
  const PLACE_NAMES = new Set(('afghanistan albania algeria andorra angola argentina armenia australia austria azerbaijan ' +
    'bahamas bahrain bangladesh barbados belarus belgium belize benin bhutan bolivia bosnia botswana brazil brunei ' +
    'bulgaria burundi cambodia cameroon canada chad chile china colombia comoros congo croatia cuba cyprus czechia ' +
    'denmark djibouti dominica ecuador egypt eritrea estonia eswatini ethiopia fiji finland france gabon gambia ' +
    'georgia germany ghana greece grenada guatemala guinea guyana haiti honduras hungary iceland india indonesia iran ' +
    'iraq ireland israel italy jamaica japan jordan kazakhstan kenya kiribati kosovo kuwait kyrgyzstan laos latvia ' +
    'lebanon lesotho liberia libya liechtenstein lithuania luxembourg madagascar malawi malaysia maldives mali malta ' +
    'mauritania mauritius mexico micronesia moldova monaco mongolia montenegro morocco mozambique myanmar namibia ' +
    'nauru nepal netherlands nicaragua niger nigeria norway oman pakistan palau palestine panama paraguay peru ' +
    'philippines poland portugal qatar romania russia rwanda samoa senegal serbia seychelles singapore slovakia ' +
    'slovenia somalia spain sudan suriname sweden switzerland syria taiwan tajikistan tanzania thailand togo tonga ' +
    'tunisia turkey turkmenistan tuvalu uganda ukraine uruguay uzbekistan vanuatu venezuela vietnam yemen zambia ' +
    'zimbabwe england scotland wales britain europe asia africa america antarctica oceania australasia arctic ' +
    'london paris berlin madrid rome tokyo beijing shanghai delhi mumbai moscow sydney melbourne toronto chicago ' +
    'boston seattle dublin edinburgh manchester birmingham glasgow cardiff belfast amsterdam brussels vienna ' +
    'stockholm oslo copenhagen helsinki lisbon athens istanbul cairo nairobi lagos singapore seoul bangkok jakarta ' +
    'dubai hollywood california texas florida oxford cambridge bristol liverpool leeds york').split(' ').concat([
    'united states', 'united kingdom', 'new zealand', 'south africa', 'south korea', 'north korea', 'saudi arabia',
    'sri lanka', 'costa rica', 'el salvador', 'czech republic', 'dominican republic', 'united arab emirates',
    'new york', 'los angeles', 'san francisco', 'hong kong', 'new delhi', 'rio de janeiro', 'buenos aires',
    'mexico city', 'cape town', 'north america', 'south america', 'latin america', 'middle east', 'east asia',
    'southeast asia', 'western europe', 'eastern europe', 'silicon valley', 'great britain', 'northern ireland',
    'washington', 'washington dc', 'the netherlands', 'european union'
  ]));

  const CASED_TOKEN = /[\p{L}\p{N}]+(?:['’.&-][\p{L}\p{N}]+)*/gu;
  const isCapitalised = (t) => /^\p{Lu}/u.test(t);
  const isAcronym = (t) => /^[\p{Lu}\p{N}.&-]{2,7}$/u.test(t) && /\p{Lu}.*\p{Lu}|\p{Lu}\p{N}/u.test(t) && !/^\p{N}+$/u.test(t);
  const lowerKey = (t) => t.toLowerCase().replace(/[’]/g, "'");

  /** sentences: [{ text, toks, prose }] in document order. */
  function extractEntities(sentences, totalWords) {
    // Lower-case usage of each word in prose, to tell names from capitalised common words
    const lowerUses = new Map();
    for (const s of sentences) {
      if (!s.prose) continue;
      for (const m of s.text.matchAll(CASED_TOKEN)) {
        if (!isCapitalised(m[0])) countInto(lowerUses, lowerKey(m[0]));
      }
    }

    const cands = new Map(); // key -> { forms, mentions: [...] }
    let pos = 0;
    sentences.forEach((s, si) => {
      const base = pos;
      pos += s.toks.length;
      if (!s.prose) return;
      const matches = Array.from(s.text.matchAll(CASED_TOKEN));
      const toks = matches.map((m) => m[0]);
      // Tokens of one name may only be separated by spaces (a comma or bracket ends it)
      const joined = (a, b) => /^\s+$/.test(s.text.slice(matches[a].index + matches[a][0].length, matches[b].index));
      let i = 0;
      while (i < toks.length) {
        if (!isCapitalised(toks[i])) {
          i += 1;
          continue;
        }
        let j = i;
        for (;;) {
          if (j + 1 < toks.length && isCapitalised(toks[j + 1]) && joined(j, j + 1)) {
            j += 1;
            continue;
          }
          let k = j + 1;
          let connectors = 0;
          while (k < toks.length && connectors < 2 && ENTITY_CONNECTORS.has(toks[k].toLowerCase()) && joined(k - 1, k)) {
            k += 1;
            connectors += 1;
          }
          if (connectors && toks[j + 1].toLowerCase() !== 'the' && k < toks.length && isCapitalised(toks[k]) && joined(k - 1, k)) {
            j = k;
            continue;
          }
          break;
        }
        let parts = toks.slice(i, j + 1);
        let start = i;
        let honorific = i > 0 && HONORIFICS.has(toks[i - 1].toLowerCase().replace(/\.$/, ''));
        // Drop leading stop words ("In London") and honorifics ("Dr Smith")
        while (parts.length > 1) {
          const lead = parts[0].toLowerCase().replace(/\.$/, '');
          if (HONORIFICS.has(lead)) honorific = true;
          else if (!STOP_WORDS.has(lead)) break;
          parts = parts.slice(1);
          start += 1;
        }
        const name = parts.join(' ');
        const key = lowerKey(name);
        const prev = start > 0 ? toks[start - 1].toLowerCase() : '';
        const next = j + 1 < toks.length ? toks[j + 1].toLowerCase() : '';
        if (!cands.has(key)) cands.set(key, { forms: new Map(), mentions: [] });
        const c = cands.get(key);
        c.forms.set(name, (c.forms.get(name) || 0) + 1);
        c.mentions.push({
          si,
          at: Math.min(1, (base + start) / Math.max(1, totalWords)),
          sentenceStart: start === 0,
          honorific,
          locative: LOCATIVES.has(prev),
          speech: SPEECH_VERBS.has(next)
        });
        i = j + 1;
      }
    });

    // Merge surnames into full names first: "Turing" → "Alan Turing" (even at a sentence start)
    const fullNames = Array.from(cands.keys()).filter((k) => {
      const w = k.split(' ');
      return w.length >= 2 && w.length <= 3 && !ORG_SUFFIXES.has(w[w.length - 1]) && !PLACE_SUFFIXES.has(w[w.length - 1]) && !PLACE_NAMES.has(k);
    });
    const surnames = new Map();
    cands.forEach((c, key) => {
      if (key.indexOf(' ') !== -1 || STOP_WORDS.has(key) || NOT_ENTITIES.has(key) || ORG_SUFFIXES.has(key) || PLACE_SUFFIXES.has(key)) return;
      const owners = fullNames.filter((k) => k.endsWith(` ${key}`));
      if (owners.length !== 1) return;
      const owner = cands.get(owners[0]);
      owner.mentions = owner.mentions.concat(c.mentions);
      c.forms.forEach((n, f) => owner.forms.set(f, (owner.forms.get(f) || 0) + n));
      surnames.set(owners[0], key);
      cands.delete(key);
    });

    // Filter: sentence-initial single words only count if the word is also capitalised mid-sentence
    const keep = new Map();
    cands.forEach((c, key) => {
      const words = key.split(' ');
      if (NOT_ENTITIES.has(key) || (words.length === 1 && STOP_WORDS.has(key))) return;
      let mentions = c.mentions;
      if (words.length === 1) {
        const mid = mentions.filter((m) => !m.sentenceStart);
        if (!mid.length) return;
        // A capitalised common word ("Search" in a title-cased phrase) is not a name
        if ((lowerUses.get(key) || 0) > mid.length) return;
      } else if (mentions.every((m) => m.sentenceStart) && words.every((w) => (lowerUses.get(w) || 0) > 0)) {
        return; // e.g. "Machine learning" only at sentence starts
      }
      keep.set(key, { key, forms: c.forms, mentions, words, surname: surnames.get(key) });
    });

    const typeOf = (e) => {
      const last = e.words[e.words.length - 1];
      const display = Array.from(e.forms.keys())[0];
      if (e.words.length === 1 && isAcronym(display)) return 'Acronym';
      if (PLACE_NAMES.has(e.key) || PLACE_NAMES.has(e.key.replace(/^the /, ''))) return 'Place';
      if (ORG_SUFFIXES.has(last) || e.words.indexOf('&') !== -1) return 'Organisation';
      if (PLACE_SUFFIXES.has(last)) return 'Place';
      const honorific = e.mentions.some((m) => m.honorific);
      const speech = e.mentions.some((m) => m.speech);
      if (honorific || (e.surname && e.words.length <= 3) || (speech && e.words.length >= 2 && e.words.length <= 3)) return 'Person';
      const locative = e.mentions.filter((m) => m.locative).length;
      if (locative >= Math.max(1, e.mentions.length / 2)) return 'Place';
      return 'Name';
    };

    return Array.from(keep.values())
      .filter((e) => e.mentions.length >= 2)
      .map((e) => {
        const forms = Array.from(e.forms.entries()).sort((a, b) => b[1] - a[1]).map(([f]) => f);
        const longest = forms.slice().sort((a, b) => b.split(' ').length - a.split(' ').length || e.forms.get(b) - e.forms.get(a))[0];
        const bins = new Array(SPREAD_BINS).fill(0);
        const deciles = new Set();
        let first = 1;
        for (const m of e.mentions) {
          bins[Math.min(SPREAD_BINS - 1, Math.floor(m.at * SPREAD_BINS))] += 1;
          deciles.add(Math.min(9, Math.floor(m.at * 10)));
          first = Math.min(first, m.at);
        }
        return {
          word: longest,
          key: `entity:${e.key}`,
          type: typeOf(e),
          freq: e.mentions.length,
          intent: null,
          forms: forms.length > 1 ? forms : undefined,
          also: e.surname ? [e.surname] : undefined,
          sentences: Array.from(new Set(e.mentions.map((m) => m.si))),
          spread: { bins, first: Math.round(first * 100), coverage: deciles.size }
        };
      })
      .sort((a, b) => b.freq - a.freq || a.spread.first - b.spread.first)
      .slice(0, 40);
  }

  /** Sentence co-occurrence links between entities (same shape as buildRelations output). */
  function entityRelations(entities) {
    const nodes = entities.slice(0, GRAPH_NODE_LIMIT);
    const counts = new Map();
    for (let a = 0; a < nodes.length; a++) {
      const sa = new Set(nodes[a].sentences);
      for (let b = a + 1; b < nodes.length; b++) {
        let shared = 0;
        for (const si of nodes[b].sentences) if (sa.has(si)) shared += 1;
        if (shared) counts.set(a * 100 + b, shared);
      }
    }
    return pruneEdges(counts);
  }

  // ---------------------------------------------------------------------------
  // 12. Competitor comparison
  // ---------------------------------------------------------------------------
  /** Stemmed content words and two-word phrases for one analysed source. */
  function termProfile(source) {
    const counts = new Map();
    const surfaces = new Map();
    let total = 0;
    const add = (key, surface) => {
      countInto(counts, key);
      if (!surfaces.has(key)) surfaces.set(key, new Map());
      const m = surfaces.get(key);
      m.set(surface, (m.get(surface) || 0) + 1);
    };
    for (const s of sentencesOf(source)) {
      const toks = s.toks;
      total += toks.length;
      for (let i = 0; i < toks.length; i++) {
        const t = toks[i];
        const content = !t.num && !t.stop && t.len >= 3;
        if (!content) continue;
        add(stem(t.w), t.w);
        const n = toks[i + 1];
        if (n && !n.num && !n.stop && n.len >= 3) add(`${stem(t.w)} ${stem(n.w)}`, `${t.w} ${n.w}`);
      }
    }
    return { counts, surfaces, total: Math.max(1, total) };
  }

  const isGenericWord = (surface) => {
    if (surface.indexOf(' ') !== -1) return false;
    const bg = getBackground();
    if (!bg) return false;
    const z = bg.zipf(surface);
    return z !== undefined && z >= 5.3;
  };

  /**
   * main: { source, results }, competitors: [{ source, results, label }]
   * Returns gaps (topics most competitors cover that the main page lacks or underuses),
   * strengths (topics only the main page covers), entity gaps, and per-page distinctive terms.
   */
  function compareSources(main, competitors) {
    const n = competitors.length;
    if (!n) return null;
    const need = n === 1 ? 1 : Math.max(2, Math.ceil(n / 2));
    const mine = termProfile(main.source);
    const theirs = competitors.map((c) => termProfile(c.source));
    const allSurfaces = new Map();
    for (const p of [mine].concat(theirs)) {
      p.surfaces.forEach((m, key) => {
        if (!allSurfaces.has(key)) allSurfaces.set(key, new Map());
        const all = allSurfaces.get(key);
        m.forEach((count, surface) => all.set(surface, (all.get(surface) || 0) + count));
      });
    }
    const displayOf = (key) => Array.from(allSurfaces.get(key).entries()).sort((a, b) => b[1] - a[1])[0][0];
    const rate = (p, key) => ((p.counts.get(key) || 0) / p.total) * 1000;
    const median = (xs) => {
      const s = xs.slice().sort((a, b) => a - b);
      return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
    };

    // Gaps
    const candidates = new Set();
    theirs.forEach((p) => p.counts.forEach((count, key) => count >= 2 && candidates.add(key)));
    const gaps = [];
    candidates.forEach((key) => {
      const using = [];
      theirs.forEach((p, i) => {
        if ((p.counts.get(key) || 0) >= 2) using.push(i);
      });
      if (using.length < need) return;
      const term = displayOf(key);
      if (isGenericWord(term)) return;
      const theirRate = median(using.map((i) => rate(theirs[i], key)));
      const yours = mine.counts.get(key) || 0;
      const yourRate = rate(mine, key);
      let status = null;
      if (!yours) status = 'missing';
      else if (yourRate < theirRate / 3) status = 'underused';
      if (!status) return;
      gaps.push({ term, key, competitors: using, theirRate: Math.round(theirRate * 10) / 10, yours, yourRate: Math.round(yourRate * 10) / 10, status });
    });
    gaps.sort((a, b) => b.competitors.length - a.competitors.length || b.theirRate - a.theirRate || a.term.localeCompare(b.term));
    // Fold single words into a two-word gap that already covers them with the same competitors
    const phraseWords = new Set();
    gaps.forEach((g) => {
      if (g.key.indexOf(' ') !== -1) g.key.split(' ').forEach((k) => phraseWords.add(`${k}|${g.competitors.join(',')}`));
    });
    // Words that are just parts of names (e.g. "salomon", "mont-blanc") belong in the entity gaps instead
    const nameWords = new Set();
    competitors.forEach((c) => (c.results.entities || []).forEach((e) => e.word.toLowerCase().split(/\s+/).forEach((w) => nameWords.add(w))));
    const topGaps = gaps
      .filter((g) => g.key.indexOf(' ') !== -1 || !phraseWords.has(`${g.key}|${g.competitors.join(',')}`))
      .filter((g) => !g.term.split(' ').every((w) => nameWords.has(w)))
      .slice(0, 25);

    // Strengths: topics you cover that no competitor mentions at all
    const strengths = [];
    mine.counts.forEach((count, key) => {
      if (count < 3 || theirs.some((p) => p.counts.has(key))) return;
      const term = displayOf(key);
      if (!isGenericWord(term)) strengths.push({ term, key, yours: count });
    });
    strengths.sort((a, b) => b.yours - a.yours || a.term.localeCompare(b.term));
    const foldWords = (items, pick) => {
      const phraseWords = new Set();
      items.forEach((it) => {
        const t = pick(it);
        if (t.indexOf(' ') !== -1) t.split(' ').forEach((w) => phraseWords.add(w));
      });
      return items.filter((it) => pick(it).indexOf(' ') !== -1 || !phraseWords.has(pick(it)));
    };

    // Distinctive terms per page: TF-IDF across this set of pages
    const profiles = [mine].concat(theirs);
    const df = new Map();
    profiles.forEach((p) => p.counts.forEach((_, key) => countInto(df, key)));
    const distinctive = profiles.map((p) => {
      const scored = [];
      p.counts.forEach((count, key) => {
        const d = df.get(key);
        if (count < 2 || d === profiles.length) return;
        const term = displayOf(key);
        if (isGenericWord(term)) return;
        scored.push([term, (count / p.total) * Math.log(profiles.length / d)]);
      });
      return foldWords(scored.sort((a, b) => b[1] - a[1]).slice(0, 12), (x) => x[0]).slice(0, 5).map(([term]) => term);
    });

    // Entity gaps: names most competitors mention that your page never does
    const mainEntities = new Set((main.results.entities || []).map((e) => e.key));
    const entityUse = new Map();
    competitors.forEach((c, i) => {
      for (const e of c.results.entities || []) {
        if (!entityUse.has(e.key)) entityUse.set(e.key, { name: e.word, type: e.type, competitors: [], mentions: 0 });
        const u = entityUse.get(e.key);
        u.competitors.push(i);
        u.mentions += e.freq;
      }
    });
    const entityGaps = [];
    entityUse.forEach((u, key) => {
      if (u.competitors.length < need || mainEntities.has(key)) return;
      if (concordance(main.source, u.name, { limit: 1 }).total) return; // mentioned, just not detected as a name
      entityGaps.push(u);
    });
    entityGaps.sort((a, b) => b.competitors.length - a.competitors.length || b.mentions - a.mentions);

    const summary = (r, label) => ({
      label,
      url: r.url,
      title: r.title,
      words: r.stats.wordsProcessed,
      score: r.score.overall,
      readability: r.stats.readingScore,
      intent: r.pageIntent.intent,
      entities: (r.entities || []).length
    });
    return {
      competitorCount: n,
      need,
      pages: [summary(main.results, 'Your page')]
        .concat(competitors.map((c, i) => summary(c.results, c.label || `Competitor ${i + 1}`)))
        .map((p, i) => ({ ...p, distinctive: distinctive[i] })),
      gaps: topGaps,
      strengths: foldWords(strengths, (x) => x.term).slice(0, 12),
      entityGaps: entityGaps.slice(0, 15)
    };
  }

  // --- Keyword in context ----------------------------------------------------
  const sentenceCache = new WeakMap();

  function sentencesOf(source) {
    let cached = sentenceCache.get(source);
    if (!cached) {
      cached = [];
      for (const b of source.blocks || []) {
        for (const text of splitSentences(b.text)) {
          const toks = wordsOf(text).map(makeToken);
          if (toks.length) cached.push({ text, toks });
        }
      }
      sentenceCache.set(source, cached);
    }
    return cached;
  }

  const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const wordPattern = (w) => escapeRe(w).replace(/'/g, "['’ʼ]").replace(/-/g, '[-‐‑]');

  /**
   * Sentences where a term is used, with character ranges to highlight.
   * opts: { stem: match all forms with the same stems (default false), limit: 10 }
   * Returns { total, sentences, items: [{ text, marks: [[start, end], ...] }] }.
   */
  function concordance(source, term, opts = {}) {
    const m = termMatcher(term);
    const empty = { total: 0, sentences: 0, items: [] };
    if (!m || !source) return empty;
    const alternatives = (opts.also || []).map(termMatcher).filter(Boolean);
    const limit = opts.limit || 10;
    const n = m.exact.length;
    let total = 0;
    let sentenceCount = 0;
    const items = [];
    for (const s of sentencesOf(source)) {
      if (s.toks.length < n) continue;
      const ws = s.toks.map((t) => t.w);
      const ss = opts.stem ? ws.map(stem) : null;
      const found = new Set();
      for (let i = 0; i + n <= ws.length; i++) {
        if (seqAt(ws, i, m.exact) || (ss && seqAt(ss, i, m.stems))) found.add(ws.slice(i, i + n).join(' '));
      }
      for (const alt of alternatives) {
        for (let i = 0; i + alt.exact.length <= ws.length; i++) {
          if (seqAt(ws, i, alt.exact)) found.add(alt.exact.join(' '));
        }
      }
      if (!found.size) continue;
      sentenceCount += 1;
      const re = new RegExp(`(?<![\\p{L}\\p{N}])(?:${Array.from(found).map((f) => f.split(' ').map(wordPattern).join('[^\\p{L}\\p{N}]+')).join('|')})(?![\\p{L}\\p{N}])`, 'giu');
      const marks = [];
      for (const hit of s.text.matchAll(re)) marks.push([hit.index, hit.index + hit[0].length]);
      total += Math.max(1, marks.length);
      if (items.length < limit) items.push(trimSnippet(s.text, marks));
    }
    return { total, sentences: sentenceCount, items };
  }

  /** Keep long sentences readable: a window around the first highlight. */
  function trimSnippet(text, marks, max = 260) {
    if (text.length <= max || !marks.length) return { text, marks };
    let start = Math.max(0, marks[0][0] - 100);
    let end = Math.min(text.length, start + max);
    if (start > 0) {
      const space = text.indexOf(' ', start);
      if (space !== -1 && space < marks[0][0]) start = space + 1;
    }
    if (end < text.length) {
      const space = text.lastIndexOf(' ', end);
      if (space > marks[0][1]) end = space;
    }
    const prefix = start > 0 ? '… ' : '';
    const shift = prefix.length - start;
    return {
      text: `${prefix}${text.slice(start, end)}${end < text.length ? ' …' : ''}`,
      marks: marks.filter(([a, b]) => a >= start && b <= end).map(([a, b]) => [a + shift, b + shift])
    };
  }

  // ---------------------------------------------------------------------------
  // 10. URL helpers
  // ---------------------------------------------------------------------------
  function parseIPv4(host) {
    const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (!m) return null;
    const parts = m.slice(1).map(Number);
    return parts.every((n) => n <= 255) ? parts : null;
  }

  function isNonPublicIPv4([a, b, c]) {
    return (
      a === 0 || a === 10 || a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 0 && c === 0) ||
      (a === 192 && b === 168) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    );
  }

  function isNonPublicIPv6(host) {
    if (host === '::' || host === '::1') return true;
    const groups = host.split(':');
    const first = groups[0];
    if (first.length === 4 && /^f[cd]/.test(first)) return true; // fc00::/7 unique local
    if (first.length === 4 && /^fe[89ab]/.test(first)) return true; // fe80::/10 link-local
    if (first.length === 4 && /^ff/.test(first)) return true; // multicast
    const mapped = host.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (mapped) {
      const hi = parseInt(mapped[1], 16);
      const lo = parseInt(mapped[2], 16);
      return isNonPublicIPv4([hi >> 8, hi & 255, lo >> 8, lo & 255]);
    }
    return false;
  }

  /**
   * Input validation for the URL box. This is a usability check, not a
   * security control: pages are fetched by third-party proxies, so SSRF
   * protection has to live on whichever server does the fetching.
   */
  function validateUrl(urlString) {
    let u;
    try {
      u = new URL(String(urlString).trim());
    } catch (e) {
      return { valid: false, error: 'That isn’t a valid URL. Include the protocol, e.g. https://example.com/page' };
    }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') {
      return { valid: false, error: 'Only http:// and https:// URLs can be analysed' };
    }
    if (u.username || u.password) {
      return { valid: false, error: 'Remove the username and password from the URL' };
    }
    const host = u.hostname.toLowerCase().replace(/^\[(.*)\]$/, '$1').replace(/\.$/, '');
    const local = 'Local and private network addresses can’t be fetched. Paste the page’s HTML into Text mode instead.';
    if (!host) return { valid: false, error: 'That URL has no host name' };
    if (host === 'localhost' || /\.(localhost|local|internal|lan|home|corp|intranet)$/.test(host)) {
      return { valid: false, error: local };
    }
    const v4 = parseIPv4(host);
    if (v4) {
      if (isNonPublicIPv4(v4)) return { valid: false, error: local };
    } else if (host.indexOf(':') !== -1) {
      if (isNonPublicIPv6(host)) return { valid: false, error: local };
    } else if (host.indexOf('.') === -1) {
      return { valid: false, error: 'Enter a full public domain, e.g. example.com' };
    }
    return { valid: true, url: u.href };
  }

  /** Wikipedia's action API allows cross-origin requests, so no proxy is needed. */
  function wikipediaApiUrl(urlString) {
    let u;
    try {
      u = new URL(urlString);
    } catch (e) {
      return null;
    }
    if (!/(^|\.)wikipedia\.org$/i.test(u.hostname)) return null;
    const m = u.pathname.match(/^\/wiki\/(.+)$/);
    if (!m) return null;
    let title;
    try {
      title = decodeURIComponent(m[1]);
    } catch (e) {
      return null;
    }
    if (/^Special:/i.test(title)) return null;
    const params = new URLSearchParams({
      action: 'parse',
      page: title,
      prop: 'text|displaytitle|headhtml',
      format: 'json',
      formatversion: '2',
      redirects: '1',
      disableeditsection: '1',
      disabletoc: '1',
      usearticle: '1',
      origin: '*'
    });
    return `https://${u.hostname.toLowerCase()}/w/api.php?${params.toString()}`;
  }

  /** Wikipedia's REST endpoint returns edge-cached article HTML with CORS enabled. */
  function wikipediaRestUrl(urlString) {
    const u = safeUrl(urlString);
    if (!u || !/(^|\.)wikipedia\.org$/i.test(u.hostname)) return null;
    const m = u.pathname.match(/^\/wiki\/(.+)$/);
    if (!m) return null;
    let title;
    try {
      title = decodeURIComponent(m[1]);
    } catch (e) {
      return null;
    }
    if (/^Special:/i.test(title)) return null;
    return `https://${u.hostname.toLowerCase()}/api/rest_v1/page/html/${encodeURIComponent(title.replace(/ /g, '_'))}`;
  }

  /** Detect bot-check / block pages that proxies return with HTTP 200. */
  function looksBlocked(html) {
    const head = String(html).slice(0, 8000).toLowerCase();
    const titleMatch = head.match(/<title[^>]*>([\s\S]*?)<\/title>/);
    const title = titleMatch ? collapse(titleMatch[1]) : '';
    if (/^(just a moment|attention required|access denied|are you a robot|security check|one more step|please verify|request blocked|403 forbidden|captcha|ddos-guard|checking your browser|verifying you are human)/.test(title)) {
      return true;
    }
    return /cf-browser-verification|_cf_chl_opt|id="px-captcha"|ddos-guard/.test(String(html).slice(0, 40000).toLowerCase());
  }

  function looksLikeWebPage(text) {
    return /<(?:html|head|body|div|p|article|main|section)\b/i.test(String(text).slice(0, 60000));
  }

  return {
    STOP_WORDS,
    INTENT_PATTERNS,
    GRAPH_NODE_LIMIT,
    THRESHOLDS,
    PLACEMENT_COLUMNS,
    porter2,
    splitSentences,
    wordsOf,
    extractFromHTML,
    blocksFromPlainText,
    looksLikeHTML,
    sourceFromText,
    countSyllables,
    analyzeReadingLevel,
    movingTTR,
    classifySearchIntent,
    classifyPageIntent,
    setBackground,
    idfOf,
    matchText: (term, text) => {
      const m = termMatcher(term);
      return m ? matchText(m, text) : 'none';
    },
    normaliseOptions,
    analyse,
    concordance,
    SPREAD_BINS,
    validateUrl,
    wikipediaApiUrl,
    wikipediaRestUrl,
    compareSources,
    isPublicIp: (host) => {
      const h = String(host).toLowerCase().replace(/^\[(.*)\]$/, '$1');
      const v4 = parseIPv4(h);
      if (v4) return !isNonPublicIPv4(v4);
      return h.indexOf(':') !== -1 ? !isNonPublicIPv6(h) : null;
    },
    looksBlocked,
    looksLikeWebPage
  };
})();

if (typeof window !== 'undefined') {
  window.KeywordCore = api;
}
if (typeof globalThis !== 'undefined') {
  globalThis.KeywordCore = api;
}

export default api;
export { api as KeywordCore };
