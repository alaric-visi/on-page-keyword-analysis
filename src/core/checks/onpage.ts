/** On-page checks: head tags, headings, indexability, images, links, structured data. */
import type { Block, Check, CheckStatus, HttpInfo, PageData } from '../types';
import { hostKey, plural, quote, safeUrl } from '../util';
import { THRESHOLDS as T, checkMaker } from './check';
import { httpChecks } from './http';

export interface OnPageContext {
  blocks: readonly Block[];
  contentWords: number;
  url: string | null;
  target: string;
  http: HttpInfo | null;
}

const check = checkMaker('onPage');

const notAvailable = (id: string, label: string): Check => check({
  id, label, status: 'na', value: 'Not available',
  detail: 'This source didn’t include the page’s <head>, so this can’t be checked.'
});

/** Same page, ignoring "www.", a trailing slash and the fragment. */
function sameUrl(a: string, b: string): boolean {
  const norm = (x: string) => {
    const u = safeUrl(x);
    if (!u) return String(x);
    const path = u.pathname.length > 1 ? u.pathname.replace(/\/+$/, '') : u.pathname;
    return `${hostKey(u.hostname)}${path}${u.search}`;
  };
  return norm(a) === norm(b);
}

/** Parse a canonical URL from an HTTP Link header, if present. */
function canonicalFromLinkHeader(link: string | undefined, base: string | null): string {
  const m = String(link || '').match(/<([^>]+)>\s*;[^,]*rel="?canonical"?/i);
  if (!m) return '';
  const u = safeUrl(m[1], base || undefined);
  return u ? u.href : m[1];
}

interface LengthSpec {
  id: string;
  label: string;
  weight: number;
  detail: string;
  text: string;
  count: number;
  min: number;
  max: number;
  missing: { status: CheckStatus; fix: string };
  multiple: { value: string; fix: string };
  tooLong: (len: number) => string;
  tooShort: (len: number) => string;
}

/** A tag that should appear once with text of a suitable length (title, meta description). */
function lengthCheck(s: LengthSpec): Check {
  const base = { id: s.id, label: s.label, detail: s.detail, weight: s.weight };
  const len = Array.from(s.text).length;
  const value = `${len} characters`;
  if (!s.text) return check({ ...base, status: s.missing.status, value: 'Missing', fix: s.missing.fix });
  if (s.count > 1) return check({ ...base, status: 'warning', value: s.multiple.value, fix: s.multiple.fix });
  if (len > s.max) return check({ ...base, status: 'warning', value, fix: s.tooLong(len) });
  if (len < s.min) return check({ ...base, status: 'warning', value, fix: s.tooShort(len) });
  return check({ ...base, status: 'good', value });
}

function titleCheck(page: PageData, target: string): Check {
  const t = page.title.text;
  const { min, max } = T.title;
  return lengthCheck({
    id: 'title',
    label: 'Title tag',
    weight: 3,
    detail: `Shown as the clickable headline in search results, which display roughly the first ${max} characters (the real limit is about 600 pixels).`,
    text: t,
    count: page.title.count,
    min,
    max,
    missing: {
      status: 'poor',
      fix: `Add a <title> tag that describes the page in about ${min}–${max} characters${target ? ` and includes “${target}”` : ''}.`
    },
    multiple: {
      value: `${page.title.count} title tags`,
      fix: `The page has ${page.title.count} <title> tags. Keep one; only one is used.`
    },
    tooLong: (len) => `The title is ${len} characters, so ${quote(t, 90)} may be cut off in results. Put the most important words first or shorten it.`,
    tooShort: (len) => `The title ${quote(t)} is only ${len} characters. A more descriptive title of ${min}–${max} characters gives searchers more reason to click.`
  });
}

function descriptionCheck(page: PageData, target: string): Check {
  const { min, max } = T.description;
  const count = page.metaDescription.count;
  return lengthCheck({
    id: 'description',
    label: 'Meta description',
    weight: 2,
    detail: `Often used as the snippet under the headline in results, though search engines may rewrite it. About ${min}–${max} characters fits.`,
    text: page.metaDescription.text,
    count,
    min,
    max,
    missing: {
      status: 'warning',
      fix: `Add a meta description of roughly ${min}–${max} characters that summarises the page${target ? ` and includes “${target}”` : ''}; otherwise search engines pick a snippet from the text.`
    },
    multiple: { value: `${count} tags`, fix: `The page has ${count} meta descriptions. Keep one.` },
    tooLong: (len) => `The meta description is ${len} characters and will likely be cut off around ${max}. Front-load the key message.`,
    tooShort: (len) => `The meta description is only ${len} characters. A fuller summary (${min}–${max} characters) gives searchers more reason to click.`
  });
}

function h1Check(page: PageData, target: string): Check {
  const n = page.h1.length;
  const base = { id: 'h1', label: 'H1 heading', detail: 'The main heading on the page. One clear H1 helps readers, assistive technology and search engines identify the topic.' };
  if (n === 0) {
    return check({
      ...base, status: 'poor', value: 'Missing', weight: 3,
      fix: `Add one H1 heading that states what the page is about${target ? `, ideally including “${target}”` : ''}.`
    });
  }
  if (n > 1) {
    return check({
      ...base, status: 'warning', value: `${n} H1s`, weight: 2,
      fix: `The page has ${n} H1 headings (${page.h1.slice(0, 2).map((h) => quote(h, 40)).join(', ')}${n > 2 ? ', …' : ''}). Multiple H1s are allowed, but a single clear H1 is easier for readers and tools to interpret.`
    });
  }
  return check({ ...base, status: 'good', value: quote(page.h1[0], 50), weight: 3 });
}

/** Subheadings in the main content, and whether their levels nest without gaps. */
function headingsCheck(ctx: OnPageContext): Check {
  const hs = ctx.blocks.filter((b) => b.type === 'heading' && b.level > 0);
  const subCount = hs.filter((h) => h.level >= 2).length;
  let skip: [Block, Block] | null = null;
  for (let i = 1; i < hs.length; i++) {
    if (hs[i].level > hs[i - 1].level + 1) {
      skip = [hs[i - 1], hs[i]];
      break;
    }
  }
  const base = {
    id: 'headings', label: 'Heading structure', weight: 2,
    detail: 'Subheadings in the main content and whether their levels nest without gaps (H2, then H3, and so on).'
  };
  if (ctx.contentWords > 600 && subCount === 0) {
    return check({
      ...base, status: 'warning', value: 'No subheadings',
      fix: `The content runs to ${plural(ctx.contentWords, 'word')} with no subheadings. Break it up with H2/H3 headings so readers and search engines can scan its structure.`
    });
  }
  if (skip) {
    const [from, to] = skip;
    return check({
      ...base, status: 'warning', value: `H${from.level} → H${to.level}`,
      fix: `Heading levels skip from H${from.level} ${quote(from.text, 40)} to H${to.level} ${quote(to.text, 40)}. Use the next level down so the outline nests properly.`
    });
  }
  return check({ ...base, status: 'good', value: plural(subCount, 'subheading') });
}

/** Robots meta tag and, when fetched by the site's page fetcher, the X-Robots-Tag header. */
function indexableCheck(page: PageData, http: HttpInfo | null): Check {
  const head = page.headAvailable;
  if (!head && !http) return notAvailable('indexable', 'Indexable');
  const headerRobots = http && http.headers ? String(http.headers['x-robots-tag'] || '').toLowerCase() : '';
  const headerNoindex = /\b(noindex|none)\b/.test(headerRobots);
  const headerNofollow = /\b(nofollow|none)\b/.test(headerRobots);
  const metaNoindex = head && page.robots.noindex;
  const metaNofollow = head && page.robots.nofollow;
  const base = {
    id: 'indexable', label: 'Indexable',
    detail: http
      ? 'Checks the robots meta tag and the X-Robots-Tag HTTP header.'
      : 'Checks the robots meta tag. The X-Robots-Tag HTTP header is only visible through the site’s own fetch proxy.'
  };
  if (metaNoindex || headerNoindex) {
    const where = metaNoindex && headerNoindex ? 'Both the robots meta tag and the X-Robots-Tag header'
      : metaNoindex ? `The robots meta tag (“${page.robots.content}”)` : `The X-Robots-Tag header (“${headerRobots}”)`;
    return check({
      ...base, status: 'poor', value: 'noindex', weight: 5,
      fix: `${where} asks search engines not to index this page. Remove “noindex” if the page should appear in results.`
    });
  }
  if (metaNofollow || headerNofollow) {
    return check({
      ...base, status: 'warning', value: 'nofollow', weight: 3,
      fix: `${metaNofollow ? 'The robots meta tag' : 'The X-Robots-Tag header'} says “nofollow”, so search engines won’t follow this page’s links. Remove it unless that’s intended.`
    });
  }
  return check({ ...base, status: 'good', value: 'Yes', weight: 5 });
}

/** Canonical link tag, or one set by an HTTP Link header. */
function canonicalCheck(page: PageData, ctx: OnPageContext): Check {
  const headerCanonical = ctx.http && ctx.http.headers ? canonicalFromLinkHeader(ctx.http.headers.link, ctx.url) : '';
  if (!page.headAvailable && !headerCanonical) return notAvailable('canonical', 'Canonical URL');
  const base = { id: 'canonical', label: 'Canonical URL', weight: 2 };
  if (!page.canonical.count && headerCanonical) {
    const detail = 'Tells search engines which URL is the preferred version of this page. Set here by an HTTP Link header.';
    return ctx.url && !sameUrl(headerCanonical, ctx.url)
      ? check({
        ...base, status: 'warning', value: 'Header points elsewhere', detail,
        fix: `The Link header’s canonical points to ${headerCanonical}, so search engines will probably index that URL instead of this one.`
      })
      : check({ ...base, status: 'good', value: 'Set by HTTP header', detail });
  }
  const detail = 'Tells search engines which URL is the preferred version of this page, so duplicates consolidate.';
  if (!page.canonical.count) {
    return check({
      ...base, status: 'warning', value: 'Missing', detail,
      fix: 'Add a canonical link (<link rel="canonical" href="…">) pointing to the preferred URL of this page.'
    });
  }
  if (page.canonical.count > 1) {
    return check({
      ...base, status: 'warning', value: `${page.canonical.count} tags`, detail,
      fix: `The page has ${page.canonical.count} canonical links. Conflicting canonicals are usually ignored; keep one.`
    });
  }
  if (ctx.url && !sameUrl(page.canonical.href, ctx.url)) {
    return check({
      ...base, status: 'warning', value: 'Points elsewhere', detail,
      fix: `The canonical link points to ${page.canonical.href}, so search engines will probably index that URL instead of this one. Fine if intended; otherwise point it at this page.`
    });
  }
  return check({ ...base, status: 'good', value: ctx.url ? 'Points to this page' : 'Present', detail });
}

function langCheck(page: PageData): Check {
  const base = {
    id: 'lang', label: 'Language', weight: 1,
    detail: 'The lang attribute on <html> tells browsers, screen readers and search engines the page’s language.'
  };
  return page.lang
    ? check({ ...base, status: 'good', value: page.lang })
    : check({ ...base, status: 'warning', value: 'Missing', fix: 'Add a lang attribute to the <html> tag, e.g. <html lang="en">.' });
}

function viewportCheck(page: PageData): Check {
  const base = { id: 'viewport', label: 'Mobile viewport', weight: 2, detail: 'A viewport meta tag lets the page scale properly on phones.' };
  return page.viewport
    ? check({ ...base, status: 'good', value: 'Present' })
    : check({
      ...base, status: 'warning', value: 'Missing',
      fix: 'Add <meta name="viewport" content="width=device-width, initial-scale=1"> so the page displays properly on phones.'
    });
}

function altCheck(page: PageData): Check {
  const im = page.images;
  const base = {
    id: 'alt', label: 'Image alt text', weight: 2,
    detail: 'Images without an alt attribute. Informative images need descriptive alt text; decorative ones should use alt="".'
  };
  if (!im.total) return check({ ...base, status: 'info', value: 'No images' });
  if (!im.missingAlt) return check({ ...base, status: 'good', value: `All ${plural(im.total, 'image')} have alt` });
  return check({
    ...base,
    status: im.missingAlt / im.total > T.altMissing ? 'poor' : 'warning',
    value: `${im.missingAlt} of ${im.total} missing`,
    fix: `${im.missingAlt} of ${plural(im.total, 'image')} have no alt attribute (e.g. ${im.missingExamples.join(', ')}). Describe informative images in alt text and use alt="" for decorative ones.`
  });
}

function linksCheck(page: PageData, contentWords: number): Check {
  const l = page.links || { total: 0, internal: 0, external: 0, nofollow: 0, generic: [], empty: 0 };
  const base = {
    id: 'links', label: 'Links', weight: 1, value: `${l.internal} internal, ${l.external} external`,
    detail: 'Links in the main content: vague link text (“click here”), links with no text, and whether the content links to other pages on the same site.'
  };
  if (l.generic.length) {
    const examples = Array.from(new Set(l.generic.map((g) => g.toLowerCase()))).slice(0, 3).map((g) => `“${g}”`).join(', ');
    return check({
      ...base, status: 'warning',
      fix: `${plural(l.generic.length, 'link')} use${l.generic.length === 1 ? 's' : ''} vague text such as ${examples}. Descriptive link text tells readers and search engines what the linked page is about.`
    });
  }
  if (l.empty) {
    return check({
      ...base, status: 'warning',
      fix: `${plural(l.empty, 'link')} in the content ${l.empty === 1 ? 'has' : 'have'} no text or label. Add link text, or alt text to linked images.`
    });
  }
  if (!l.internal && contentWords > 300) {
    return check({
      ...base, status: 'warning',
      fix: 'The main content doesn’t link to any other page on the same site. Linking to related pages helps readers and helps search engines discover them.'
    });
  }
  return check({ ...base, status: 'good' });
}

function schemaCheck(page: PageData): Check {
  const sc = page.schema;
  const base = {
    id: 'schema', label: 'Structured data', weight: 1,
    detail: 'Schema.org markup (JSON-LD or microdata) can make a page eligible for rich results such as review stars or FAQs. It isn’t required.'
  };
  if (sc.invalid) {
    return check({
      ...base, status: 'warning', value: `${sc.invalid} invalid block${sc.invalid === 1 ? '' : 's'}`,
      fix: `${plural(sc.invalid, 'JSON-LD block')} contain${sc.invalid === 1 ? 's' : ''} invalid JSON and will be ignored by search engines. Validate it with a structured data testing tool.`
    });
  }
  if (sc.types.length) return check({ ...base, status: 'good', value: sc.types.slice(0, 4).join(', ') });
  return check({ ...base, status: 'info', value: 'None found' });
}

function socialCheck(page: PageData): Check {
  const missing = (['title', 'description', 'image'] as const).filter((k) => !page.og[k]).map((k) => `og:${k}`);
  const base = {
    id: 'social', label: 'Social previews', weight: 1,
    detail: 'Open Graph tags control the preview card when the page is shared on social media and in messaging apps.'
  };
  return missing.length
    ? check({
      ...base, status: 'warning', value: missing.length === 3 ? 'No Open Graph tags' : `Missing ${missing.join(', ')}`,
      fix: `Add ${missing.join(', ')} so links to this page show a proper preview when shared.`
    })
    : check({ ...base, status: 'good', value: 'Open Graph complete' });
}

export function onPageChecks(page: PageData, ctx: OnPageContext): Check[] {
  const head = page.headAvailable;
  return [
    ...(ctx.http ? httpChecks(ctx.http) : []),
    head ? titleCheck(page, ctx.target) : notAvailable('title', 'Title tag'),
    head ? descriptionCheck(page, ctx.target) : notAvailable('description', 'Meta description'),
    h1Check(page, ctx.target),
    headingsCheck(ctx),
    indexableCheck(page, ctx.http),
    canonicalCheck(page, ctx),
    head ? langCheck(page) : notAvailable('lang', 'Language'),
    head ? viewportCheck(page) : notAvailable('viewport', 'Mobile viewport'),
    altCheck(page),
    linksCheck(page, ctx.contentWords),
    schemaCheck(page),
    head ? socialCheck(page) : notAvailable('social', 'Social previews')
  ];
}
