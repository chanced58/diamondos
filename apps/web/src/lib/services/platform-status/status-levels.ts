/** Thresholds and wording of the status page's top row. Pure: callers pass `now`. */

import { formatDuration, formatMetric } from './format';
import type { MetricPoint, MetricSeries, StatusLevel, StatusTile } from './types';

const WARNING_PERCENT = 80;
const CRITICAL_PERCENT = 90;
const SLOW_RESPONSE_MS = 500;
const MIN_STALE_MS = 15 * 60_000;
const RECENT_FAILURE_MS = 24 * 60 * 60_000;

function percentOf(used: number, total: number): number {
  return (used * 100) / total;
}

function percentLevel(percent: number): StatusLevel {
  if (percent >= CRITICAL_PERCENT) return 'critical';
  return percent >= WARNING_PERCENT ? 'warning' : 'ok';
}

/** Rounded down, so the text never reaches a threshold the color hasn't. */
function percentText(percent: number): string {
  return `${Math.floor(percent)}% of limit`;
}

/** The latest point that has a value and a readable time. */
export function newestValue(points: MetricPoint[]): { at: number; value: number } | null {
  let newest: { at: number; value: number } | null = null;
  for (const point of points) {
    if (point.value === null) continue;
    const at = Date.parse(point.at);
    if (Number.isNaN(at)) continue;
    if (!newest || at > newest.at) newest = { at, value: point.value };
  }
  return newest;
}

/** 15 minutes, or twice the series' spacing when that is longer. The smallest gap, so a hole
 * in the series doesn't count as its spacing. */
function staleAfterMs(points: MetricPoint[]): number {
  const times = points
    .map((point) => Date.parse(point.at))
    .filter((time) => !Number.isNaN(time))
    .sort((a, b) => a - b);
  const gaps = times.slice(1).map((time, index) => time - times[index]);
  const spacing = gaps.filter((gap) => gap > 0);
  return Math.max(MIN_STALE_MS, spacing.length > 0 ? 2 * Math.min(...spacing) : 0);
}

/** The newest value, unless the series stopped reporting. */
function freshValue(points: MetricPoint[], now: Date): number | null {
  const newest = newestValue(points);
  if (!newest || now.getTime() - newest.at > staleAfterMs(points)) return null;
  return newest.value;
}

interface MemoryReading {
  used: number;
  unit: string;
  limit: { value: number; unit: string } | null;
  percent: number | null;
}

/** The current limit with the same label when there is one, else the smallest. */
function limitFor(label: string, limits: MetricSeries[], now: Date): MemoryReading['limit'] {
  const sameLabel = limits.filter((series) => series.label === label);
  const candidates = (sameLabel.length > 0 ? sameLabel : limits).flatMap((series) => {
    const value = freshValue(series.points, now);
    return value !== null && value > 0 ? [{ value, unit: series.unit }] : [];
  });
  return candidates.sort((a, b) => a.value - b.value)[0] ?? null;
}

/** The newest reading of each instance that is still reporting. */
function memoryReadings(
  memory: MetricSeries[],
  limits: MetricSeries[],
  now: Date,
): MemoryReading[] {
  return memory.flatMap((series) => {
    const used = freshValue(series.points, now);
    if (used === null) return [];
    const limit = limitFor(series.label, limits, now);
    const comparable = limit && limit.unit.toLowerCase() === series.unit.toLowerCase();
    return [
      {
        used,
        unit: series.unit,
        limit,
        percent: comparable ? percentOf(used, limit.value) : null,
      },
    ];
  });
}

/** The fullest instance; but one that can't be compared comes before instances that are fine,
 * so it never hides behind them. */
function readingToShow(readings: MemoryReading[]): MemoryReading | undefined {
  const [highest, ...others] = [...readings].sort(
    (a, b) => (b.percent ?? -1) - (a.percent ?? -1) || b.used - a.used,
  );
  if (!highest || highest.percent === null || percentLevel(highest.percent) !== 'ok')
    return highest;
  return others.find((reading) => reading.percent === null) ?? highest;
}

export function memoryTile(memory: MetricSeries[], limit: MetricSeries[], now: Date): StatusTile {
  const shown = readingToShow(memoryReadings(memory, limit, now));
  if (!shown) return { level: 'unknown', value: 'Unknown', detail: 'No recent memory reading' };

  const used = formatMetric(shown.used, shown.unit);
  if (shown.percent === null || !shown.limit) {
    const detail = shown.limit
      ? `Limit is in ${shown.limit.unit}`
      : 'No recent limit to compare with';
    return { level: 'unknown', value: used, detail };
  }
  return {
    level: percentLevel(shown.percent),
    value: percentText(shown.percent),
    detail: `${used} of ${formatMetric(shown.limit.value, shown.limit.unit)}`,
  };
}

export function processMemoryTile(sample: { heapUsed: number; heapLimit: number }): StatusTile {
  const detail = 'This server process, JavaScript heap';
  if (sample.heapLimit <= 0) return { level: 'unknown', value: 'Unknown', detail };
  const percent = percentOf(sample.heapUsed, sample.heapLimit);
  return { level: percentLevel(percent), value: percentText(percent), detail };
}

function uptimeText(uptimeSec: number): string {
  const minutes = Math.floor(uptimeSec / 60);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  if (days > 0) return `up ${days}d ${hours % 24}h`;
  if (hours > 0) return `up ${hours}h ${minutes % 60}m`;
  return `up ${minutes}m`;
}

export function serverTile(input: {
  suspended: boolean | null;
  failedAt: string | null;
  uptimeSec: number;
  now: Date;
}): StatusTile {
  const detail = uptimeText(input.uptimeSec);
  if (input.suspended === null) return { level: 'unknown', value: 'Unknown', detail };
  if (input.suspended) return { level: 'critical', value: 'Suspended', detail };
  if (input.failedAt) {
    const failedMs = Date.parse(input.failedAt);
    if (Number.isNaN(failedMs)) return { level: 'unknown', value: 'Unknown', detail };
    if (input.now.getTime() - failedMs <= RECENT_FAILURE_MS) {
      return { level: 'warning', value: 'Failed recently', detail };
    }
  }
  return { level: 'ok', value: 'Running', detail };
}

export function databaseTile(input: {
  responseMs: number | null;
  connections: number | null;
  maxConnections: number | null;
}): StatusTile {
  const { responseMs, connections, maxConnections } = input;
  if (responseMs === null) {
    return { level: 'critical', value: 'Not answering', detail: 'The test query failed' };
  }

  const time = formatDuration(responseMs);
  const known = connections !== null && maxConnections !== null && maxConnections > 0;
  const detail = known
    ? `${time}, ${connections} of ${maxConnections} connections`
    : `${time}, connections unknown`;
  const usage: StatusLevel = known
    ? percentLevel(percentOf(connections, maxConnections))
    : 'unknown';

  if (usage === 'critical') return { level: usage, value: 'Connections nearly full', detail };
  if (responseMs > SLOW_RESPONSE_MS) return { level: 'warning', value: 'Slow', detail };
  if (usage === 'warning') return { level: usage, value: 'Many connections', detail };
  return { level: usage, value: 'Answering', detail };
}
