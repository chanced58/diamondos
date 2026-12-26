/** Which series a chart draws and how each one looks. */

import type { MetricSeries } from '@/lib/services/platform-status/types';
import { stackSeries } from './chart-geometry';

export interface DrawnSeries extends MetricSeries {
  stroke: string;
  fill: string;
  dash?: string;
  isError?: boolean;
}

// Four colors and five dashes repeat together only after 20 lines. Red is kept for errors.
const LINE_COLORS = [
  { stroke: 'stroke-blue-600', fill: 'fill-blue-600' },
  { stroke: 'stroke-amber-600', fill: 'fill-amber-600' },
  { stroke: 'stroke-purple-600', fill: 'fill-purple-600' },
  { stroke: 'stroke-emerald-600', fill: 'fill-emerald-600' },
];
const LINE_DASHES = [undefined, '9 3', '2 3', '9 3 2 3', '16 5'];

const BAR_COLORS = [
  { stroke: 'stroke-blue-600', fill: 'fill-blue-600' },
  { stroke: 'stroke-emerald-600', fill: 'fill-emerald-600' },
  { stroke: 'stroke-purple-600', fill: 'fill-purple-600' },
];
const OTHER_COLOR = { stroke: 'stroke-gray-500', fill: 'fill-gray-500' };
const ERROR_COLOR = { stroke: 'stroke-red-600', fill: 'fill-red-600' };

function isErrorStatus(label: string): boolean {
  return /^[5-9]\d\d\b/.test(label.trim());
}

/** Several series drawn as one; a lone series keeps its own name. */
function foldSeries(series: MetricSeries[], prefix: string): MetricSeries {
  if (series.length === 1) return series[0];
  const names = series.map((one) => one.label).join(', ');
  return stackSeries(series, prefix ? `${prefix} (${names})` : names);
}

function seriesTotal(series: MetricSeries): number {
  return series.points.reduce((sum, point) => sum + (point.value ?? 0), 0);
}

/** Errors first, so they sit on the baseline; the smallest series past the colors become Other. */
export function barSeries(series: MetricSeries[]): DrawnSeries[] {
  const errors = series.filter((one) => isErrorStatus(one.label));
  const rest = series.filter((one) => !isErrorStatus(one.label));
  const largest = [...rest]
    .sort((a, b) => seriesTotal(b) - seriesTotal(a))
    .slice(0, BAR_COLORS.length);
  const kept = rest.filter((one) => largest.includes(one));
  const folded = rest.filter((one) => !largest.includes(one));

  const drawn: DrawnSeries[] = kept.map((one, index) => ({ ...one, ...BAR_COLORS[index] }));
  if (folded.length > 0) drawn.push({ ...foldSeries(folded, 'Other'), ...OTHER_COLOR });
  if (errors.length > 0) {
    drawn.unshift({ ...foldSeries(errors, ''), ...ERROR_COLOR, isError: true });
  }
  return drawn;
}

export function lineSeries(series: MetricSeries[]): DrawnSeries[] {
  return series.map((one, index) => ({
    ...one,
    ...LINE_COLORS[index % LINE_COLORS.length],
    dash: LINE_DASHES[index % LINE_DASHES.length],
  }));
}
