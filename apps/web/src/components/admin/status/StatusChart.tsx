import type { JSX } from 'react';
import type { MetricSeries } from '@/lib/services/platform-status/types';
import {
  barSlots,
  chartScale,
  isolatedPoints,
  linePath,
  pointsInWindow,
  sampleTimes,
  stackSeries,
  summarize,
  type ChartScale,
} from './chart-geometry';

export interface ChartMarker {
  at: string;
  label: string;
  kind: 'deploy' | 'failure';
}

interface StatusChartProps {
  title: string;
  series: MetricSeries[];
  kind: 'line' | 'bar';
  start: string;
  end: string;
  limit?: { value: number; label: string };
  markers?: ChartMarker[];
  /** False when the page lists the same moments elsewhere. */
  listMarkers?: boolean;
  format: (value: number) => string;
  emptyText?: string;
}

interface DrawnSeries extends MetricSeries {
  stroke: string;
  fill: string;
  dash?: string;
  isError?: boolean;
}

// The drawing stretches to its container, so WIDTH is only a unit; HEIGHT is real pixels.
// Strokes keep their width (non-scaling-stroke) and all text is HTML, so neither distorts.
const WIDTH = 600;
const HEIGHT = 140;
const MIN_ERROR_HEIGHT = 2;
const LONG_WINDOW_MS = 48 * 3_600_000;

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
const OTHER_COLOR = { stroke: 'stroke-gray-400', fill: 'fill-gray-400' };
const ERROR_COLOR = { stroke: 'stroke-red-600', fill: 'fill-red-600' };

export const MARKER_STYLE = {
  deploy: { glyph: '▲', text: 'text-gray-600', stroke: 'stroke-gray-500' },
  failure: { glyph: '✕', text: 'text-red-700', stroke: 'stroke-red-600' },
};

const DAY_FORMAT = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
});
const CLOCK_FORMAT = new Intl.DateTimeFormat('en-US', {
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  timeZone: 'UTC',
});

function formatDay(time: number): string {
  return DAY_FORMAT.format(time);
}

function formatMoment(time: number): string {
  return `${formatDay(time)}, ${CLOCK_FORMAT.format(time)} UTC`;
}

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
function barSeries(series: MetricSeries[]): DrawnSeries[] {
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

function lineSeries(series: MetricSeries[]): DrawnSeries[] {
  return series.map((one, index) => ({
    ...one,
    ...LINE_COLORS[index % LINE_COLORS.length],
    dash: LINE_DASHES[index % LINE_DASHES.length],
  }));
}

function valuesByTime(series: MetricSeries, scale: ChartScale): Map<number, number> {
  const values = new Map<number, number>();
  for (const { time, value } of pointsInWindow(series.points, scale)) {
    if (value !== null) values.set(time, (values.get(time) ?? 0) + value);
  }
  return values;
}

function Lines({ series, scale }: { series: DrawnSeries[]; scale: ChartScale }): JSX.Element {
  return (
    <>
      {series.map((one, index) => (
        <g key={index} fill="none" strokeLinecap="round" strokeLinejoin="round">
          <path
            data-line
            className={one.stroke}
            d={linePath(one.points, scale)}
            strokeWidth="2"
            strokeDasharray={one.dash}
            vectorEffect="non-scaling-stroke"
          />
          {/* A zero-length round-capped stroke stays a circle when the drawing stretches. */}
          {isolatedPoints(pointsInWindow(one.points, scale)).map((point) => (
            <path
              key={point.time}
              data-dot
              className={one.stroke}
              d={`M${scale.x(point.time)} ${scale.y(point.value)}h0`}
              strokeWidth="8"
              vectorEffect="non-scaling-stroke"
            />
          ))}
        </g>
      ))}
    </>
  );
}

function Bars({
  series,
  scale,
  times,
}: {
  series: DrawnSeries[];
  scale: ChartScale;
  times: number[];
}): JSX.Element {
  const slots = barSlots(times.map(scale.x), WIDTH);
  const values = series.map((one) => valuesByTime(one, scale));
  return (
    <>
      {times.map((time, timeIndex) => {
        let top = HEIGHT;
        return (
          <g key={time}>
            {series.map((one, index) => {
              const value = values[index].get(time) ?? 0;
              if (value <= 0) return null;
              const exact = HEIGHT - scale.y(value);
              // A few errors among thousands of requests would otherwise be invisible.
              const height = one.isError ? Math.max(exact, MIN_ERROR_HEIGHT) : exact;
              top -= height;
              // A sliver of surface between stacked segments.
              const gap = height > 3 ? 1 : 0;
              return (
                <rect
                  key={index}
                  data-bar
                  className={one.fill}
                  x={slots[timeIndex].x}
                  y={top + gap}
                  width={slots[timeIndex].width}
                  height={height - gap}
                />
              );
            })}
          </g>
        );
      })}
    </>
  );
}

/** Full-height invisible columns, one per sample time, whose native tooltip gives the values. */
function HoverColumns({
  series,
  scale,
  times,
  format,
}: {
  series: MetricSeries[];
  scale: ChartScale;
  times: number[];
  format: (value: number) => string;
}): JSX.Element {
  const values = series.map((one) => valuesByTime(one, scale));
  const centers = times.map(scale.x);
  // Daily points carry dates only: a clock time of 00:00 would mean nothing.
  const daily = series.every((one) => one.points.every((point) => !point.at.includes('T')));

  function describe(time: number): string {
    const moment = daily ? formatDay(time) : formatMoment(time);
    const readings = series.flatMap((one, index) => {
      const value = values[index].get(time);
      if (value === undefined) return [];
      return [series.length === 1 ? format(value) : `${one.label}: ${format(value)}`];
    });
    return series.length === 1
      ? `${moment}: ${readings.join('')}`
      : [moment, ...readings].join('\n');
  }

  return (
    <>
      {times.map((time, index) => {
        const left = index === 0 ? 0 : (centers[index - 1] + centers[index]) / 2;
        const right =
          index === times.length - 1 ? WIDTH : (centers[index] + centers[index + 1]) / 2;
        return (
          <rect
            key={time}
            className="fill-gray-500 opacity-0 hover:opacity-10"
            x={left}
            y={0}
            width={right - left}
            height={HEIGHT}
          >
            <title>{describe(time)}</title>
          </rect>
        );
      })}
    </>
  );
}

function Legend({
  series,
  kind,
  format,
}: {
  series: DrawnSeries[];
  kind: 'line' | 'bar';
  format: (value: number) => string;
}): JSX.Element {
  return (
    <ul data-legend className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-600">
      {series.map((one, index) => (
        <li key={index} className="flex min-w-0 items-center gap-1.5">
          <svg width="28" height="10" className="shrink-0" aria-hidden="true">
            {kind === 'line' ? (
              <path
                className={one.stroke}
                d="M0 5h28"
                strokeWidth="2"
                strokeDasharray={one.dash}
                fill="none"
              />
            ) : (
              <rect className={one.fill} x="9" width="10" height="10" />
            )}
          </svg>
          <span className="min-w-0 break-words">
            <span className="font-medium text-gray-700">{one.label}</span>{' '}
            {summarize(one.points, format)}
          </span>
        </li>
      ))}
    </ul>
  );
}

interface PlacedMarker extends ChartMarker {
  time: number;
}

function MarkerList({ markers }: { markers: PlacedMarker[] }): JSX.Element {
  return (
    <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-600">
      {markers.map((marker, index) => (
        <li key={index} className="min-w-0 break-words">
          <span aria-hidden="true" className={MARKER_STYLE[marker.kind].text}>
            {MARKER_STYLE[marker.kind].glyph}
          </span>{' '}
          {formatMoment(marker.time)}: {marker.label}
        </li>
      ))}
    </ul>
  );
}

function limitText(
  limit: { value: number; label: string },
  format: (value: number) => string,
): string {
  const value = format(limit.value);
  return limit.label.includes(value) ? limit.label : `${limit.label} ${value}`;
}

/** A line or stacked bar chart drawn on the server. Times are UTC. */
export function StatusChart({
  title,
  series,
  kind,
  start,
  end,
  limit,
  markers = [],
  listMarkers = true,
  format,
  emptyText = 'No data for this period',
}: StatusChartProps): JSX.Element {
  const window = { start: Date.parse(start), end: Date.parse(end) };
  const shown = series
    .map((one) => ({
      ...one,
      // Everything below, summaries included, covers only the window, in time order.
      points: one.points
        .filter((point) => pointsInWindow([point], window).length > 0)
        .sort((a, b) => Date.parse(a.at) - Date.parse(b.at)),
    }))
    .filter((one) => sampleTimes([one], window).length > 0);

  if (shown.length === 0) {
    return (
      <figure className="min-w-0">
        <figcaption className="text-sm font-medium text-gray-900">{title}</figcaption>
        <p className="mt-2 text-sm text-gray-500">{emptyText}</p>
      </figure>
    );
  }

  const isBar = kind === 'bar';
  const total = isBar ? stackSeries(shown, 'Total') : null;
  const scale = chartScale({
    series: total ? [total] : shown,
    limit: limit?.value,
    start,
    end,
    width: WIDTH,
    height: HEIGHT,
  });
  const drawn = isBar ? barSeries(shown) : lineSeries(shown);
  const times = sampleTimes(shown, scale);
  const placed: PlacedMarker[] = markers
    .map((marker) => ({ ...marker, time: Date.parse(marker.at) }))
    .filter((marker) => marker.time >= scale.start && marker.time <= scale.end)
    .sort((a, b) => a.time - b.time);

  const parts = drawn.map((one) => `${one.label}: ${summarize(one.points, format)}`);
  const totalSummary = summarize((total ?? shown[0]).points, format);
  const summaries = shown.length === 1 ? [totalSummary] : parts;
  if (total && shown.length > 1) summaries.unshift(`Total: ${totalSummary}`);
  const name = [title, ...summaries, ...(limit ? [limitText(limit, format)] : [])].join('. ');

  const axisTime = scale.end - scale.start > LONG_WINDOW_MS ? formatDay : formatMoment;
  const percent = (time: number) => `${(scale.x(time) / WIDTH) * 100}%`;

  return (
    <figure className="min-w-0">
      <figcaption className="text-sm font-medium text-gray-900">{title}</figcaption>
      {(isBar || shown.length === 1) && (
        <p className="text-xs text-gray-500">
          {shown.length > 1 && 'Total: '}
          {/* A chart of errors alone has no legend to say what the red means. */}
          {shown.length === 1 && drawn[0].isError && `${drawn[0].label}: `}
          {totalSummary}
        </p>
      )}

      <div
        className={`mt-1 flex gap-2 text-xs tabular-nums text-gray-500 ${limit ? 'pt-5' : 'pt-2'}`}
      >
        <div
          aria-hidden="true"
          className="flex shrink-0 flex-col justify-between text-right leading-none"
          style={{ height: HEIGHT }}
        >
          <span>{format(scale.yMax)}</span>
          <span>{format(scale.yMax / 2)}</span>
          <span>{format(0)}</span>
        </div>

        <div className="min-w-0 flex-1">
          <div className="relative">
            <svg
              role="img"
              aria-label={name}
              viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
              preserveAspectRatio="none"
              className="block w-full overflow-visible"
              style={{ height: HEIGHT }}
            >
              {[0, HEIGHT / 2, HEIGHT].map((y) => (
                <path
                  key={y}
                  className="stroke-gray-300"
                  strokeOpacity={y === HEIGHT ? 1 : 0.5}
                  d={`M0 ${y}H${WIDTH}`}
                  vectorEffect="non-scaling-stroke"
                />
              ))}
              {isBar ? (
                <Bars series={drawn} scale={scale} times={times} />
              ) : (
                <Lines series={drawn} scale={scale} />
              )}
              {placed.map((marker, index) => (
                <path
                  key={index}
                  data-marker={marker.kind}
                  className={MARKER_STYLE[marker.kind].stroke}
                  d={`M${scale.x(marker.time)} 0V${HEIGHT}`}
                  vectorEffect="non-scaling-stroke"
                />
              ))}
              {limit && (
                <path
                  data-limit
                  className="stroke-gray-700"
                  d={`M0 ${scale.y(limit.value)}H${WIDTH}`}
                  strokeWidth="1.5"
                  strokeDasharray="5 5"
                  vectorEffect="non-scaling-stroke"
                />
              )}
              <HoverColumns series={shown} scale={scale} times={times} format={format} />
            </svg>
            {limit && (
              <span
                className="pointer-events-none absolute right-0 -translate-y-full pb-0.5 leading-none text-gray-700"
                style={{ top: scale.y(limit.value) }}
              >
                {limitText(limit, format)}
              </span>
            )}
          </div>

          {placed.length > 0 && (
            // Failures sit on their own row, so a deploy at the same moment can't cover one.
            <div aria-hidden="true" className="relative h-7 leading-4">
              {placed.map((marker, index) => (
                <span
                  key={index}
                  className={`absolute -translate-x-1/2 ${MARKER_STYLE[marker.kind].text} ${
                    marker.kind === 'failure' ? 'top-3' : 'top-0'
                  }`}
                  style={{ left: percent(marker.time) }}
                  title={`${formatMoment(marker.time)}: ${marker.label}`}
                >
                  {MARKER_STYLE[marker.kind].glyph}
                </span>
              ))}
            </div>
          )}

          <div className="mt-1 flex justify-between gap-2">
            <span>{axisTime(scale.start)}</span>
            <span className="text-right">{axisTime(scale.end)}</span>
          </div>
        </div>
      </div>

      {shown.length > 1 && <Legend series={drawn} kind={kind} format={format} />}
      {listMarkers && placed.length > 0 && <MarkerList markers={placed} />}
    </figure>
  );
}
