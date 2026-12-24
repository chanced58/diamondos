import type { MetricPoint, MetricSeries } from '@/lib/services/platform-status/types';

/** Maps times and values to chart coordinates; y grows downwards, as in SVG. */
export interface ChartScale {
  start: number;
  end: number;
  width: number;
  height: number;
  yMax: number;
  x: (time: number) => number;
  y: (value: number) => number;
}

/** A point inside the window, its time parsed. A null value is a gap. */
export interface TimedPoint {
  time: number;
  value: number | null;
}

const NICE_STEPS = [1, 1.5, 2, 3, 4, 5, 6, 8, 10];
const MAX_BAR_WIDTH = 24;
const BAR_FILL = 0.8;

/** The next round number up; bytes round in binary units, so labels read "80 MB". */
function niceCeiling(value: number, unit: string): number {
  let base = 1;
  if (unit.toLowerCase() === 'bytes') {
    while (value / base >= 1024) base *= 1024;
  }
  const scaled = value / base;
  const magnitude = 10 ** Math.floor(Math.log10(scaled));
  const step = NICE_STEPS.find((candidate) => candidate * magnitude >= scaled) ?? 10;
  return step * magnitude * base;
}

/** The points inside the window in time order, with unreadable times dropped. */
export function pointsInWindow(
  points: MetricPoint[],
  window: { start: number; end: number },
): TimedPoint[] {
  return points
    .map((point) => ({
      time: Date.parse(point.at),
      value: point.value !== null && Number.isFinite(point.value) ? point.value : null,
    }))
    .filter((point) => point.time >= window.start && point.time <= window.end)
    .sort((a, b) => a.time - b.time);
}

function knownValues(points: TimedPoint[]): number[] {
  return points.flatMap((point) => (point.value === null ? [] : [point.value]));
}

export function chartScale(input: {
  series: MetricSeries[];
  limit?: number;
  start: string;
  end: string;
  width: number;
  height: number;
}): ChartScale {
  const { width, height, limit = 0 } = input;
  const start = Date.parse(input.start);
  const end = Date.parse(input.end);
  const highest = input.series
    .flatMap((series) => knownValues(pointsInWindow(series.points, { start, end })))
    .reduce((max, value) => Math.max(max, value), 0);

  let yMax = 1;
  if (limit > 0 && limit >= highest) yMax = limit;
  else if (highest > 0) yMax = niceCeiling(highest, input.series[0]?.unit ?? '');

  const span = end - start;
  return {
    start,
    end,
    width,
    height,
    yMax,
    x: (time) => (span > 0 ? ((time - start) / span) * width : width / 2),
    y: (value) => height - (value / yMax) * height,
  };
}

function coordinate(value: number): string {
  return String(Number(value.toFixed(2)));
}

/** An SVG path through the points; a null point breaks the line. */
export function linePath(points: MetricPoint[], scale: ChartScale): string {
  let penDown = false;
  let path = '';
  for (const point of pointsInWindow(points, scale)) {
    if (point.value === null) {
      penDown = false;
      continue;
    }
    const command = penDown ? 'L' : 'M';
    path += `${command}${coordinate(scale.x(point.time))} ${coordinate(scale.y(point.value))}`;
    penDown = true;
  }
  return path;
}

/** Points with a gap on both sides: a line can't show them, so they need a dot. */
export function isolatedPoints(points: TimedPoint[]): { time: number; value: number }[] {
  return points.flatMap(({ time, value }, index) => {
    const joined =
      (points[index - 1]?.value ?? null) !== null || (points[index + 1]?.value ?? null) !== null;
    return value === null || joined ? [] : [{ time, value }];
  });
}

/** Every time at which some series has a value, once each, in order. */
export function sampleTimes(
  series: MetricSeries[],
  window: { start: number; end: number },
): number[] {
  const times = series.flatMap((one) =>
    pointsInWindow(one.points, window)
      .filter((point) => point.value !== null)
      .map((point) => point.time),
  );
  return [...new Set(times)].sort((a, b) => a - b);
}

/** Several series added up by time. A time with no value in any of them has no point. */
export function stackSeries(series: MetricSeries[], label: string): MetricSeries {
  const window = { start: -Infinity, end: Infinity };
  const totals = new Map<number, number>();
  for (const one of series) {
    for (const { time, value } of pointsInWindow(one.points, window)) {
      if (value !== null) totals.set(time, (totals.get(time) ?? 0) + value);
    }
  }
  const points = [...totals]
    .sort(([a], [b]) => a - b)
    .map(([time, value]) => ({ at: new Date(time).toISOString(), value }));
  return { label, unit: series[0]?.unit ?? '', points };
}

/**
 * Where each bar sits, given ascending centers. Bars share a width set by the usual
 * spacing, narrowed only where a neighbour is closer, and trimmed at the plot's edges.
 */
export function barSlots(centers: number[], width: number): { x: number; width: number }[] {
  const gaps = centers.slice(1).map((center, index) => center - centers[index]);
  const usualGap = [...gaps].sort((a, b) => a - b)[Math.floor(gaps.length / 2)] ?? Infinity;
  return centers.map((center, index) => {
    const nearest = Math.min(usualGap, gaps[index - 1] ?? Infinity, gaps[index] ?? Infinity);
    const half = Math.min(MAX_BAR_WIDTH, nearest * BAR_FILL) / 2;
    const left = Math.max(0, center - half);
    return { x: left, width: Math.min(width, center + half) - left };
  });
}

export function summarize(points: MetricPoint[], format: (v: number) => string): string {
  const values = knownValues(pointsInWindow(points, { start: -Infinity, end: Infinity }));
  if (values.length === 0) return 'No data';
  const lowest = values.reduce((a, b) => Math.min(a, b));
  const highest = values.reduce((a, b) => Math.max(a, b));
  const newest = values[values.length - 1];
  return `Lowest ${format(lowest)}, highest ${format(highest)}, newest ${format(newest)}`;
}
