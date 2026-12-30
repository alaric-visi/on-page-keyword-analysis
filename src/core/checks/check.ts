/** Check construction and thresholds shared by the check groups. */
import type { Check, CheckGroup, CheckStatus } from '../types';

/*
 * Thresholds. Readability, depth and title/description lengths follow common
 * guidance. Repetition and stuffing were calibrated on the 500 texts of the
 * Brown corpus: 95% keep at least 80% distinct words per 50-content-word
 * window, and 99% keep their most frequent content word under 4% of words.
 */
export const THRESHOLDS = {
  readability: { good: 50, warning: 30 },
  depth: { good: 600, warning: 300 },
  repetition: { good: 0.78, warning: 0.68 },
  stuffing: { warning: 4, poor: 6 },
  title: { min: 30, max: 60 },
  description: { min: 70, max: 160 },
  altMissing: 0.2
} as const;

/** Points per scored status; info and na aren't scored. */
export const STATUS_POINTS: Partial<Record<CheckStatus, number>> = { good: 100, warning: 60, poor: 20 };

export interface CheckSpec {
  id: string;
  label: string;
  status: CheckStatus;
  value: string | number;
  detail: string;
  /** What to do about it; kept only for warnings and problems. */
  fix?: string | null;
  /** Weight in the group score; ignored for unscored statuses. */
  weight?: number;
}

/** A check builder for one group. */
export function checkMaker(group: CheckGroup): (spec: CheckSpec) => Check {
  return ({ id, label, status, value, detail, fix = null, weight = 0 }) => ({
    group,
    id,
    label,
    status,
    value: String(value),
    detail,
    recommendation: (status === 'warning' || status === 'poor') && fix ? fix : null,
    weight: STATUS_POINTS[status] !== undefined ? weight : 0
  });
}

/** Good at or above one threshold, a warning at or above a lower one, otherwise poor. */
export const statusAtLeast = (value: number, t: { good: number; warning: number }): 'good' | 'warning' | 'poor' =>
  value >= t.good ? 'good' : value >= t.warning ? 'warning' : 'poor';

export const stuffingStatus = (density: number): CheckStatus =>
  density > THRESHOLDS.stuffing.poor ? 'poor' : density >= THRESHOLDS.stuffing.warning ? 'warning' : 'good';
