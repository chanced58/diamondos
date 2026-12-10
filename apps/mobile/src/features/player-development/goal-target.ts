import type { GoalMetricKey } from '@baseball/shared';

/** The typed target as a number, or null when no stat is picked (a hidden leftover target is ignored) or it is blank. */
export function parseGoalTarget(metric: GoalMetricKey | null, typed: string): number | null {
  if (metric === null || typed.trim() === '') return null;
  return Number(typed);
}
