/** Small helpers shared across the engine. */
export { fmt, pct1, plural } from '../shared/format';

/** Collapse runs of whitespace and trim. */
export const collapse = (s: unknown): string => String(s || '').replace(/\s+/g, ' ').trim();

/** Add `n` (one by default) to a key's running total. */
export const countInto = <K>(map: Map<K, number>, key: K, n = 1): Map<K, number> => map.set(key, (map.get(key) || 0) + n);

/** The value for a key, made and stored first when it's missing. */
export function getOrAdd<K, V>(map: Map<K, V>, key: K, make: () => V): V {
  let value = map.get(key);
  if (value === undefined) {
    value = make();
    map.set(key, value);
  }
  return value;
}

/** Counted entries, e.g. a map's, largest count first (the original order breaks ties). */
export const byCount = <K>(entries: Iterable<[K, number]>): [K, number][] => Array.from(entries).sort((a, b) => b[1] - a[1]);

export function safeUrl(href: string, base?: string): URL | null {
  try {
    return new URL(href, base);
  } catch {
    return null;
  }
}

/** Percent-decoded text, or the text as it is when its escapes are malformed (e.g. "100%.jpg"). */
export function decodeOr(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** Indexing directives in a robots meta tag or X-Robots-Tag header. */
export const robotsDirectives = (content: string): { noindex: boolean; nofollow: boolean } => ({
  noindex: /\b(noindex|none)\b/.test(content),
  nofollow: /\b(nofollow|none)\b/.test(content)
});

/** Host name without "www.", for same-site comparisons. */
export const hostKey = (host: string): string => String(host).toLowerCase().replace(/^www\./, '');

/** Curly-quoted text, shortened with an ellipsis past `max` characters. */
export function quote(s: string, max = 70): string {
  const t = collapse(s);
  return `“${t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t}”`;
}
