/** Daily snapshots to chart series. A running total becomes a value per day. */

import type { DatabaseSnapshot, DatabaseTrends, MetricPoint } from './types';

const HOUR_MS = 60 * 60_000;
const MIN_DAY_MS = 20 * HOUR_MS;
const MAX_DAY_MS = 28 * HOUR_MS;

/** True when the two snapshots are about a day apart and share their counters. */
function comparable(earlier: DatabaseSnapshot, later: DatabaseSnapshot): boolean {
  const gap = Date.parse(later.capturedAt) - Date.parse(earlier.capturedAt);
  return gap >= MIN_DAY_MS && gap <= MAX_DAY_MS && earlier.statsReset === later.statsReset;
}

function dailyValues(
  rows: DatabaseSnapshot[],
  total: (row: DatabaseSnapshot) => number,
): MetricPoint[] {
  return rows.slice(1).map((later, index) => {
    const earlier = rows[index];
    const difference = total(later) - total(earlier);
    const value = comparable(earlier, later) && difference >= 0 ? difference : null;
    return { at: earlier.capturedOn, value };
  });
}

export function buildDatabaseTrends(rows: DatabaseSnapshot[]): DatabaseTrends {
  const oldestFirst = [...rows].sort((a, b) => Date.parse(a.capturedAt) - Date.parse(b.capturedAt));
  return {
    since: oldestFirst[0]?.capturedOn ?? null,
    size: oldestFirst.map((row) => ({ at: row.capturedOn, value: row.sizeBytes })),
    transactionsPerDay: dailyValues(oldestFirst, (row) => row.transactions),
    busyMsPerDay: dailyValues(oldestFirst, (row) => row.activeMs),
  };
}
