import type { JSX } from 'react';
import { formatUtcTimestamp } from '@/lib/format-utc-timestamp';
import { formatMetric } from '@/lib/services/platform-status/format';
import type {
  RenderSection,
  RenderStatus,
} from '@/lib/services/platform-status/load-render-status';
import type { PeriodWindow } from '@/lib/services/platform-status/period';
import type { RenderEvent } from '@/lib/services/platform-status/render-client';
import { newestValue } from '@/lib/services/platform-status/status-levels';
import type { MetricSeries, Section } from '@/lib/services/platform-status/types';
import { MARKER_STYLE, StatusChart, type ChartMarker } from './StatusChart';
import { StatusTable } from './StatusTable';

const MARKER_KINDS: Record<string, ChartMarker['kind']> = {
  deploy_ended: 'deploy',
  server_failed: 'failure',
};

/** The one message every part failed with, null when some part loaded or they differ. */
function sharedFailure(status: RenderStatus): string | null {
  const parts: Section<unknown>[] = Object.values(status);
  const messages = new Set(parts.map((part) => (part.ok ? null : part.message)));
  return messages.size === 1 ? [...messages][0] : null;
}

/** "build_failed" as "Build failed". */
function readable(value: string): string {
  const words = value.replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function newestFirst<T extends { at: string }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

function chartMarkers(events: RenderEvent[]): ChartMarker[] {
  return events.flatMap(({ at, type, label, detail }) => {
    const kind = MARKER_KINDS[type];
    return kind ? [{ at, kind, label: detail ? `${label} (${detail})` : label }] : [];
  });
}

/** The smallest newest limit, from those in the metric's own unit when there are any. */
function smallestLimit(
  limits: MetricSeries[],
  unit: string,
): { value: number; unit: string; comparable: boolean } | null {
  const readings = limits.flatMap((series) => {
    const newest = newestValue(series.points);
    if (!newest || newest.value <= 0) return [];
    const comparable = series.unit.toLowerCase() === unit.toLowerCase();
    return [{ value: newest.value, unit: series.unit, comparable }];
  });
  const [smallest] = readings.sort(
    (a, b) => Number(b.comparable) - Number(a.comparable) || a.value - b.value,
  );
  return smallest ?? null;
}

function FailedPart({ title, message }: { title: string; message: string }): JSX.Element {
  return (
    <div className="min-w-0">
      <h3 className="text-sm font-medium text-gray-900">{title}</h3>
      <p className="mt-2 text-sm text-red-700">{message}</p>
    </div>
  );
}

function MetricChart({
  title,
  kind,
  metric,
  limits,
  range,
  markers,
}: {
  title: string;
  kind: 'line' | 'bar';
  metric: Section<MetricSeries[]>;
  limits?: Section<MetricSeries[]>;
  range: PeriodWindow;
  markers: ChartMarker[];
}): JSX.Element {
  if (!metric.ok) return <FailedPart title={title} message={metric.message} />;

  const unit = metric.data[0]?.unit ?? '';
  const reading = limits?.ok ? smallestLimit(limits.data, unit) : null;
  const limit = metric.data.length > 0 ? reading : null;
  return (
    <div className="min-w-0">
      <StatusChart
        title={title}
        kind={kind}
        series={metric.data}
        start={range.start}
        end={range.end}
        limit={limit?.comparable ? { value: limit.value, label: 'Limit' } : undefined}
        markers={markers}
        listMarkers={false}
        format={(value) => formatMetric(value, unit)}
      />
      {limit && !limit.comparable && (
        <p className="mt-1 text-xs text-gray-600">Limit: {formatMetric(limit.value, limit.unit)}</p>
      )}
      {limits?.ok && !reading && <p className="mt-1 text-xs text-gray-600">Limit: unknown</p>}
      {limits && !limits.ok && (
        <p className="mt-1 text-xs text-red-700">{`Limit: ${limits.message}`}</p>
      )}
    </div>
  );
}

/** Why the memory tile is Unknown, null when nothing failed or the chart already says it. */
function memoryTileFailure(status: RenderStatus): string | null {
  const { memory, memoryLimit, memoryNow, memoryLimitNow } = status;
  if (memory.ok && !memoryNow.ok) return memoryNow.message;
  if (memoryLimit.ok && !memoryLimitNow.ok) return memoryLimitNow.message;
  return null;
}

/** What the charts' marks mean. Their times are in the events table, not under every chart. */
function MarkerKey({ markers }: { markers: ChartMarker[] }): JSX.Element | null {
  const kinds = [
    { kind: 'deploy' as const, label: 'Deploy ended' },
    { kind: 'failure' as const, label: 'Server failed' },
  ].filter(({ kind }) => markers.some((marker) => marker.kind === kind));
  if (kinds.length === 0) return null;
  return (
    <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-600">
      {kinds.map(({ kind, label }) => (
        <span key={kind}>
          <span aria-hidden="true" className={MARKER_STYLE[kind].text}>
            {MARKER_STYLE[kind].glyph}
          </span>{' '}
          {label}
        </span>
      ))}
      <span>Times are under Recent events.</span>
    </p>
  );
}

function EventsTable({ events }: { events: RenderStatus['events'] }): JSX.Element {
  const title = 'Recent events';
  if (!events.ok) return <FailedPart title={title} message={events.message} />;

  const rows = newestFirst(events.data.events);
  return (
    <StatusTable
      title={title}
      note={events.data.truncated ? 'Showing 100 events. There may be more.' : undefined}
      columns={['Time', 'Event', 'Detail']}
      emptyText={rows.length === 0 ? 'No events in this period.' : undefined}
    >
      {rows.map((event) => (
        <tr key={event.id} className="border-b border-gray-100 align-top">
          <td className="whitespace-nowrap px-4 py-2 text-gray-700">
            {formatUtcTimestamp(event.at)}
          </td>
          <td
            className={`whitespace-nowrap px-4 py-2 ${event.type === 'server_failed' ? 'text-red-700' : 'text-gray-900'}`}
          >
            {event.label}
          </td>
          <td className="px-4 py-2 text-gray-700">
            <div className="min-w-[10rem] [overflow-wrap:anywhere]">{event.detail ?? '—'}</div>
          </td>
        </tr>
      ))}
    </StatusTable>
  );
}

function DeploysTable({ deploys }: { deploys: RenderStatus['deploys'] }): JSX.Element {
  const title = 'Recent deploys';
  if (!deploys.ok) return <FailedPart title={title} message={deploys.message} />;

  const rows = newestFirst(deploys.data);
  return (
    <StatusTable
      title={title}
      columns={['Time', 'Status', 'Commit', 'Trigger']}
      emptyText={rows.length === 0 ? 'No deploys.' : undefined}
    >
      {rows.map((deploy) => (
        <tr key={deploy.id} className="border-b border-gray-100 align-top">
          <td className="whitespace-nowrap px-4 py-2 text-gray-700">
            {formatUtcTimestamp(deploy.at)}
          </td>
          <td
            className={`whitespace-nowrap px-4 py-2 ${
              deploy.status.includes('failed') ? 'text-red-700' : 'text-gray-900'
            }`}
          >
            {readable(deploy.status)}
          </td>
          <td className="px-4 py-2 text-gray-700">
            <div className="min-w-[14rem] [overflow-wrap:anywhere]">{deploy.commit ?? '—'}</div>
          </td>
          <td className="whitespace-nowrap px-4 py-2 text-gray-700">
            {deploy.trigger ? readable(deploy.trigger) : '—'}
          </td>
        </tr>
      ))}
    </StatusTable>
  );
}

function ServiceLine({ service }: { service: RenderStatus['service'] }): JSX.Element {
  if (!service.ok) {
    return <p className="mb-3 text-sm text-red-700">{`Service: ${service.message}`}</p>;
  }
  const { name, plan, region, suspended } = service.data;
  const parts = [
    name,
    ...(plan ? [`${readable(plan)} plan`] : []),
    ...(region ? [readable(region)] : []),
    ...(suspended ? ['Suspended'] : []),
  ];
  return <p className="mb-3 break-words text-sm text-gray-500">{parts.join(' · ')}</p>;
}

function LoadedStatus({
  status,
  range,
}: {
  status: RenderStatus;
  range: PeriodWindow;
}): JSX.Element {
  const markers = status.events.ok ? chartMarkers(status.events.data.events) : [];
  const memoryFailure = memoryTileFailure(status);
  // The events row already shows its own failure; this one explains an Unknown server tile.
  const failureCheck = status.events.ok && !status.lastFailureAt.ok ? status.lastFailureAt : null;

  return (
    <>
      <ServiceLine service={status.service} />
      <div className="mb-6 space-y-6 rounded-xl border border-gray-200 bg-white p-4">
        <MarkerKey markers={markers} />
        <MetricChart
          title="Memory"
          kind="line"
          metric={status.memory}
          limits={status.memoryLimit}
          range={range}
          markers={markers}
        />
        <MetricChart
          title="CPU"
          kind="line"
          metric={status.cpu}
          limits={status.cpuLimit}
          range={range}
          markers={markers}
        />
        <MetricChart
          title="Requests"
          kind="bar"
          metric={status.requests}
          range={range}
          markers={markers}
        />
      </div>
      <div className="space-y-6">
        {memoryFailure && <FailedPart title="Memory right now" message={memoryFailure} />}
        {failureCheck && (
          <FailedPart title="Failures in the last 24 hours" message={failureCheck.message} />
        )}
        <EventsTable events={status.events} />
        <DeploysTable deploys={status.deploys} />
      </div>
    </>
  );
}

/** The web server, as Render reports it. */
export function RenderPanel({
  render,
  range,
}: {
  render: RenderSection;
  range: PeriodWindow;
}): JSX.Element {
  const refusal = render.connected ? sharedFailure(render.status) : null;
  return (
    <section>
      <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-gray-500">
        Web server
      </h2>
      {!render.connected && <p className="break-words text-gray-500">{render.message}</p>}
      {refusal && <p className="text-red-700">{refusal}</p>}
      {render.connected && !refusal && <LoadedStatus status={render.status} range={range} />}
    </section>
  );
}
