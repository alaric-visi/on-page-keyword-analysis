/** Small helpers shared across the engine. */
export { fmt, pct1, plural } from '../shared/format';

/** Collapse runs of whitespace and trim. */
export const collapse = (s: unknown): string => String(s || '').replace(/\s+/g, ' ').trim();

export const countInto = <K>(map: Map<K, number>, key: K): Map<K, number> => map.set(key, (map.get(key) || 0) + 1);

export function safeUrl(href: string, base?: string): URL | null {
  try {
    return new URL(href, base);
  } catch {
    return null;
  }
}

/** Host name without "www.", for same-site comparisons. */
export const hostKey = (host: string): string => String(host).toLowerCase().replace(/^www\./, '');

/** Curly-quoted text, shortened with an ellipsis past `max` characters. */
export function quote(s: string, max = 70): string {
  const t = collapse(s);
  return `“${t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t}”`;
}
