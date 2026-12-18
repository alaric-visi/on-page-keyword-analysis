/** Background English word frequencies: IDF for TF-IDF, and "too common to matter" tests. */
import { STOP_WORDS } from './text/tokens';
import { ZIPF_FLOOR, zipf } from '../wordfreq-en';

function zipfOf(word: string): number {
  const z = zipf(word);
  if (z !== undefined) return z;
  if (word.indexOf('-') !== -1) {
    return Math.min(...word.split('-').filter(Boolean).map((p) => {
      const pz = zipf(p);
      return pz === undefined ? ZIPF_FLOOR : pz;
    }));
  }
  return ZIPF_FLOOR;
}

/**
 * IDF estimated from general English: −log10 P(word) = 9 − Zipf.
 * For phrases, the mean over the phrase's content words.
 */
export function idfOf(surface: string): number | null {
  const all = String(surface).split(' ').filter(Boolean);
  const parts = all.filter((p) => !STOP_WORDS.has(p));
  const use = parts.length ? parts : all;
  if (!use.length) return null;
  return use.reduce((sum, p) => sum + (9 - zipfOf(p)), 0) / use.length;
}

/** A single word common enough in general English (Zipf ≥ 5.3) to say little about a topic. */
export function isGenericWord(surface: string): boolean {
  if (surface.indexOf(' ') !== -1) return false;
  const z = zipf(surface);
  return z !== undefined && z >= 5.3;
}
