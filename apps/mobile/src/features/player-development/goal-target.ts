import { GOAL_STAT_METRICS, type GoalMetricKey } from '@baseball/shared';

/** A percent stat (K%) is typed and shown as a percent (20) and stored as a fraction (0.2), as on the web. */
export function isPercentMetric(metric: GoalMetricKey | null): boolean {
  return metric !== null && GOAL_STAT_METRICS.find((candidate) => candidate.key === metric)?.format === 'pct';
}

/** The typed target as a number, or null when no stat is picked (a hidden leftover target is ignored) or it is blank. */
export function parseGoalTarget(metric: GoalMetricKey | null, typed: string): number | null {
  if (metric === null || typed.trim() === '') return null;
  const value = Number(typed);
  return isPercentMetric(metric) ? value / 100 : value;
}

/** A stored target as the form shows it: a percent stat in percent, rounded to two decimals; blank for none. */
export function goalTargetText(metric: GoalMetricKey | null, target: number | null): string {
  if (target === null) return '';
  return isPercentMetric(metric) ? String(Math.round(target * 10000) / 100) : String(target);
}
