/** JSON export: the full results, plus the comparison and which competitors were used. */
import type { Comparison, Results } from '../../core';
import type { Competitor } from '../state';

/**
 * Raise when a field is renamed, removed or changes meaning, so scripts reading
 * exports can tell. 1: first versioned export (secondary keywords, long sentences,
 * placement rows with `kind`).
 */
export const SCHEMA_VERSION = 1;

export function toJson(r: Results, cmp: Comparison | null, competitors: Competitor[]): string {
  const comparison = cmp ? { ...cmp, competitors: competitors.map((c) => ({ label: c.label, url: c.url, error: c.error ?? null })) } : null;
  return JSON.stringify({ schemaVersion: SCHEMA_VERSION, ...r, ...(comparison ? { comparison } : {}) }, null, 2);
}
