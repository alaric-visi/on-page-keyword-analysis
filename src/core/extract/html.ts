/** HTML → readable content blocks, plus page metadata for the on-page checks. */
import { wordsOf } from '../text/tokens';
import type { Block, BlockType, Extracted, LinkStats, PageData } from '../types';
import { collapse, hostKey, safeUrl } from '../util';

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

const GENERIC_ANCHORS = new Set([
  'click here', 'click', 'here', 'read more', 'more', 'learn more', 'this link', 'link', 'this page',
  'continue', 'continue reading', 'go', 'find out more', 'see more', 'details', 'more info',
  'more information', 'this', 'view more'
]);

/** Base for resolving relative links when the page has no URL (pasted HTML). */
const PLACEHOLDER_BASE = 'https://page.invalid/';

const textLength = (el: Element): number => collapse(el.textContent).length;
const all = (root: ParentNode, selector: string): Element[] => Array.from(root.querySelectorAll(selector));

function headingLevelOf(el: Element): number {
  if (/^H[1-6]$/.test(el.tagName)) return Number(el.tagName[1]);
  if (el.classList && el.classList.contains('mw-heading')) {
    const h = el.querySelector('h1, h2, h3, h4, h5, h6');
    return h ? Number(h.tagName[1]) : 0;
  }
  return 0;
}

/** Remove "References", "External links" etc. and everything up to the next heading of the same level. */
function removeBoilerplateSections(doc: Document): void {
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
function densestParagraphContainer(rootEl: Element): Element | null {
  const scores = new Map<Element, number>();
  rootEl.querySelectorAll('p, pre, blockquote').forEach((p) => {
    const len = textLength(p);
    if (len < 40) return;
    const parent = p.parentElement;
    if (!parent) return;
    scores.set(parent, (scores.get(parent) || 0) + len);
    const grand = parent.parentElement;
    if (grand) scores.set(grand, (scores.get(grand) || 0) + len / 2);
  });
  let best: Element | null = null;
  let bestScore = 0;
  for (const [el, s] of scores) {
    if (s > bestScore) {
      best = el;
      bestScore = s;
    }
  }
  if (!best || bestScore < 200) return null;
  // Climb when the article is split across sibling containers (e.g. one <div> per section)
  let found: Element = best;
  for (let i = 0; i < 2; i++) {
    const up: Element | null = found.parentElement;
    if (up && (scores.get(up) || 0) > bestScore * 0.6) found = up;
    else break;
  }
  return found;
}

function collectBlocks(rootEl: Element): Block[] {
  const blocks: Block[] = [];
  let buf = '';
  let bufType: BlockType = 'para';
  let bufLevel = 0;
  const flush = () => {
    const text = collapse(buf.replace(CITATION_RE, ' '));
    if (text && /[\p{L}\p{N}]/u.test(text)) blocks.push({ type: bufType, level: bufLevel, text });
    buf = '';
  };
  const walk = (node: Node, ctxType: BlockType, ctxLevel: number) => {
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType === 3) {
        if (!buf.trim()) {
          bufType = ctxType;
          bufLevel = ctxLevel;
        }
        buf += child.nodeValue;
      } else if (child.nodeType === 1) {
        const tag = (child as Element).tagName.toUpperCase();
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

// --- Page data for the on-page audit -------------------------------------------

/** Top-level schema.org types from JSON-LD (including @graph members) and microdata. */
function collectSchema(doc: Document): PageData['schema'] {
  const types = new Set<string>();
  let invalid = 0;
  const add = (t: unknown) => {
    if (typeof t === 'string' && t) types.add(t.replace(/^https?:\/\/schema\.org\//i, ''));
  };
  const addNode = (node: unknown): void => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      node.forEach(addNode);
      return;
    }
    const obj = node as Record<string, unknown>;
    const t = obj['@type'];
    if (Array.isArray(t)) t.forEach(add);
    else add(t);
    if (obj['@graph']) addNode(obj['@graph']);
    if (obj.mainEntity && typeof obj.mainEntity === 'object') addNode(obj.mainEntity);
  };
  doc.querySelectorAll('script[type="application/ld+json"]').forEach((el) => {
    try {
      addNode(JSON.parse(el.textContent || ''));
    } catch {
      invalid += 1;
    }
  });
  doc.querySelectorAll('[itemtype]').forEach((el) => {
    if (el.parentElement && el.parentElement.closest('[itemscope]')) return; // nested item
    String(el.getAttribute('itemtype') || '').split(/\s+/).forEach((t) => add(t.split('/').pop()));
  });
  return { types: Array.from(types), invalid };
}

function metaByName(doc: Document, name: string): string[] {
  return all(doc, 'meta[name]')
    .filter((m) => String(m.getAttribute('name')).toLowerCase() === name)
    .map((m) => collapse(m.getAttribute('content')));
}

function metaByProperty(doc: Document, prop: string): string {
  const el = all(doc, 'meta[property]').find((m) => String(m.getAttribute('property')).toLowerCase() === prop);
  return el ? collapse(el.getAttribute('content')) : '';
}

function linksWithRel(doc: Document, rel: string): Element[] {
  return all(doc, 'link[rel]').filter((l) => String(l.getAttribute('rel')).toLowerCase().split(/\s+/).indexOf(rel) !== -1);
}

/** Metadata gathered from the untouched document (before scripts and furniture are removed). */
function collectPageData(doc: Document, url: string | null, headAvailable: boolean): PageData {
  const base = url || PLACEHOLDER_BASE;
  const titles = all(doc, 'title').filter((t) => !t.closest('svg'));
  const descriptions = metaByName(doc, 'description');
  const robotsContent = metaByName(doc, 'robots').concat(metaByName(doc, 'googlebot')).join(', ').toLowerCase();
  const canonicals = linksWithRel(doc, 'canonical');
  const canonicalHref = canonicals.length ? collapse(canonicals[0].getAttribute('href')) : '';
  const canonicalUrl = canonicalHref ? safeUrl(canonicalHref, base) : null;

  const images = all(doc, 'img').filter((img) => {
    if (img.closest('noscript')) return false;
    const w = img.getAttribute('width');
    const h = img.getAttribute('height');
    return !(w === '0' || w === '1' || h === '0' || h === '1');
  });
  const decorative = (img: Element) => img.getAttribute('role') === 'presentation' || img.getAttribute('aria-hidden') === 'true';
  const missingAlt = images.filter((img) => !img.hasAttribute('alt') && !decorative(img));
  const fileName = (img: Element) => {
    const src = img.getAttribute('src') || img.getAttribute('data-src') || '';
    const u = safeUrl(src, base);
    const name = u ? decodeURIComponent(u.pathname.split('/').pop() || '') : src;
    return name.slice(0, 60) || '(no src)';
  };

  const ctaTexts = all(doc, 'button, [role="button"], input[type="submit"], input[type="button"], a[class*="btn"], a[class*="button"]')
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
    twitterCard: metaByName(doc, 'twitter:card')[0] || '',
    hreflangCount: linksWithRel(doc, 'alternate').filter((l) => l.hasAttribute('hreflang')).length,
    schema: collectSchema(doc),
    images: {
      total: images.length,
      missingAlt: missingAlt.length,
      emptyAlt: images.filter((img) => img.getAttribute('alt') === '').length,
      missingExamples: missingAlt.slice(0, 3).map(fileName),
      alts: images.map((img) => collapse(img.getAttribute('alt'))).filter(Boolean)
    },
    h1: all(doc, 'h1').map((h) => collapse(h.textContent)).filter(Boolean),
    ctaTexts,
    hasPasswordField: !!doc.querySelector('input[type="password"]'),
    pageWords: 0,
    links: null
  };
}

/** Links inside the main content. Without a page URL, relative links count as internal. */
function collectLinks(rootEl: Element, url: string | null): LinkStats {
  const base = url || PLACEHOLDER_BASE;
  const pageHost = hostKey(new URL(base).hostname);
  const out: LinkStats = { total: 0, internal: 0, external: 0, nofollow: 0, empty: 0, generic: [] };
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

function countWords(rootEl: Element): number {
  const walker = (rootEl.ownerDocument as Document).createTreeWalker(rootEl, 4); // text nodes
  const parts: string[] = [];
  while (walker.nextNode()) parts.push(walker.currentNode.nodeValue || '');
  return wordsOf(parts.join(' ')).length;
}

/** The element holding the main content: a known content container, else the densest paragraphs. */
function findContentRoot(doc: Document, body: Element): Element {
  const bodyLen = textLength(body);
  for (const selector of CONTENT_SELECTORS) {
    let best: Element | null = null;
    let bestLen = 0;
    for (const el of all(doc, selector)) {
      const len = textLength(el);
      if (len > bestLen) {
        best = el;
        bestLen = len;
      }
    }
    if (best && bestLen >= 200 && bestLen >= bodyLen * 0.2) return best;
  }
  return densestParagraphContainer(body) || body;
}

export interface ExtractEnv {
  /** DOMParser implementation (defaults to the global one). */
  DOMParser?: typeof DOMParser;
  url?: string | null;
  /**
   * Whether the HTML includes the page's <head>. Defaults to whether it contains a
   * <head>, <title> or <meta> (pasted article fragments usually don't).
   */
  headAvailable?: boolean;
}

/** Parse HTML into { title, blocks, text, page }. */
export function extractFromHTML(html: string, env: ExtractEnv = {}): Extracted {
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

  const rootEl = findContentRoot(doc, body);
  page.links = collectLinks(rootEl, url);
  const blocks = collectBlocks(rootEl);
  return { title, blocks, text: blocks.map((b) => b.text).join('\n'), page };
}
