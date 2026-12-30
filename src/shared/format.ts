/** Formatting helpers shared by the engine and the UI. Numbers use British formatting to match the copy. */

export const fmt = (n: number): string => Number(n).toLocaleString('en-GB');

/** One decimal place with a percent sign: 3.25 → "3.3%". */
export const pct1 = (n: number): string => `${(Math.round(n * 10) / 10).toFixed(1)}%`;

/** "1 word", "2 words"; pass `many` for irregular plurals. */
export const plural = (n: number, word: string, many?: string): string => `${fmt(n)} ${n === 1 ? word : many || `${word}s`}`;

export const capitalise = (s: string): string => (s ? s[0].toUpperCase() + s.slice(1) : s);

export const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

/** Host name without "www.", or the input when it isn't a URL. */
export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

export const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err));
