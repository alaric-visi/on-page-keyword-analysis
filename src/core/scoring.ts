/** Group scores, the overall score and the "fix first" list. */
import { STATUS_POINTS } from './checks/check';
import type { Check, CheckGroup, CheckStatus, GroupScore, Score } from './types';

/** Worst first. */
export const STATUS_ORDER: Record<CheckStatus, number> = { poor: 0, warning: 1, good: 2, info: 3, na: 4 };
const GROUP_WEIGHTS: Record<CheckGroup, number> = { content: 0.4, onPage: 0.35, target: 0.25 };
const MAX_RECOMMENDATIONS = 8;

/** Weighted mean of the scored checks' points, or null when nothing is scored. */
function groupScore(checks: readonly Check[]): number | null {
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

/** groups: the checks of each group, or null when the group doesn't apply. */
export function buildScore(groups: Record<CheckGroup, Check[] | null>): Score {
  const out: Score = { overall: 0, groups: { content: null, onPage: null, target: null }, recommendations: [] };
  let weightSum = 0;
  let scoreSum = 0;
  for (const name of Object.keys(GROUP_WEIGHTS) as CheckGroup[]) {
    const checks = groups[name];
    if (!checks) continue;
    const group: GroupScore = { score: groupScore(checks), checks };
    out.groups[name] = group;
    if (group.score !== null) {
      weightSum += GROUP_WEIGHTS[name];
      scoreSum += GROUP_WEIGHTS[name] * group.score;
    }
  }
  out.overall = weightSum ? Math.round(scoreSum / weightSum) : 0;
  const actionable: Check[] = [];
  for (const g of Object.values(out.groups)) {
    if (g) g.checks.forEach((c) => c.recommendation && actionable.push(c));
  }
  actionable.sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || b.weight - a.weight);
  out.recommendations = actionable.slice(0, MAX_RECOMMENDATIONS)
    .map((c) => ({ group: c.group, checkId: c.id, status: c.status, text: c.recommendation as string }));
  return out;
}
