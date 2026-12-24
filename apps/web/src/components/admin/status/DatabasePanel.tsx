import type { JSX } from 'react';
import { formatBytes, formatCount, formatDuration } from '@/lib/services/platform-status/format';
import type {
  DatabaseSection,
  DatabaseStatus,
} from '@/lib/services/platform-status/load-database-status';
import type { DatabaseTrends, MetricPoint } from '@/lib/services/platform-status/types';
import { StatusChart } from './StatusChart';
import { StatusTable } from './StatusTable';

const TREND_DAYS = 90;
const DAY_MS = 24 * 60 * 60_000;

const NUMBER_CELL = 'whitespace-nowrap px-4 py-2 tabular-nums text-gray-700';

function utcDate(iso: string): string {
  return new Date(iso).toISOString().slice(0, 10);
}

/** Rounded down, so 99.96 doesn't read as 100%. Rounds off float noise first. */
function oneDecimalDown(percent: number): number {
  return Math.floor(Math.round(percent * 100) / 10) / 10;
}

function Figures({ status }: { status: DatabaseStatus }): JSX.Element {
  const { connections } = status;
  const figures = [
    { label: 'Size', value: formatBytes(status.sizeBytes) },
    {
      label: 'Connections',
      value: `${formatCount(connections.total)} of ${formatCount(status.maxConnections)}`,
      detail: `${connections.active} active, ${connections.idle} idle, ${connections.other} other`,
    },
    {
      label: 'Cache hits',
      value:
        status.cacheHitPct === null
          ? 'Unknown'
          : `${formatCount(oneDecimalDown(status.cacheHitPct))}%`,
    },
    { label: 'Longest query now', value: formatDuration(status.longestActiveSeconds * 1000) },
    { label: 'Waiting on a lock', value: formatCount(status.lockWaiters) },
  ];
  return (
    <dl className="grid grid-cols-2 gap-4 rounded-xl border border-gray-200 bg-white p-4 sm:grid-cols-3 lg:grid-cols-5">
      {figures.map((figure) => (
        <div key={figure.label} className="min-w-0">
          <dt className="text-sm text-gray-500">{figure.label}</dt>
          <dd className="font-semibold text-gray-900">{figure.value}</dd>
          {figure.detail && <dd className="text-xs text-gray-500">{figure.detail}</dd>}
        </div>
      ))}
    </dl>
  );
}

function QueriesTable({ status }: { status: DatabaseStatus }): JSX.Element {
  const since = status.queriesSince ? utcDate(status.queriesSince) : 'an unknown date';
  return (
    <StatusTable
      title="Queries taking the most time"
      note={`Totals since ${since}`}
      columns={['Query', 'Calls', 'Average', 'Total']}
      emptyText={status.topQueries.length === 0 ? 'No queries recorded.' : undefined}
    >
      {status.topQueries.map((query, index) => (
        // The same text can appear twice, so the rank is the key.
        <tr key={index} className="border-b border-gray-100 align-top">
          <td className="px-4 py-2 font-mono text-xs text-gray-900">
            <div className="min-w-[16rem] [overflow-wrap:anywhere]">
              {query.query ?? (
                <span className="font-sans text-gray-500">
                  Query text hidden: it may contain values.
                </span>
              )}
            </div>
          </td>
          <td className={NUMBER_CELL}>{formatCount(query.calls)}</td>
          <td className={NUMBER_CELL}>{formatDuration(query.meanMs)}</td>
          <td className={NUMBER_CELL}>{formatDuration(query.totalMs)}</td>
        </tr>
      ))}
    </StatusTable>
  );
}

function TablesTable({ status }: { status: DatabaseStatus }): JSX.Element {
  return (
    <StatusTable
      title="Largest tables"
      columns={['Table', 'Size', 'Rows (estimate)', 'Dead rows']}
      emptyText={status.largestTables.length === 0 ? 'No tables.' : undefined}
    >
      {status.largestTables.map((table) => (
        <tr key={table.name} className="border-b border-gray-100">
          <td className="px-4 py-2 text-gray-900">{table.name}</td>
          <td className={NUMBER_CELL}>{formatBytes(table.sizeBytes)}</td>
          <td className={NUMBER_CELL}>{formatCount(table.rowEstimate)}</td>
          <td className={NUMBER_CELL}>{formatCount(table.deadRows)}</td>
        </tr>
      ))}
    </StatusTable>
  );
}

function TrendCharts({
  trends,
  checkedAt,
}: {
  trends: DatabaseTrends;
  checkedAt: string;
}): JSX.Element {
  if (trends.since === null) {
    return <p className="mt-2 text-sm text-gray-500">No daily snapshots yet.</p>;
  }
  if (trends.size.length < 2) {
    return (
      <p className="mt-2 text-sm text-gray-500">
        {`Collecting since ${trends.since}. The first trend shows after two daily snapshots.`}
      </p>
    );
  }

  // Daily points sit at midnight UTC, so the window opens at one.
  const start = `${utcDate(new Date(Date.parse(checkedAt) - TREND_DAYS * DAY_MS).toISOString())}T00:00:00.000Z`;
  const series = (label: string, unit: string, points: MetricPoint[]) => [{ label, unit, points }];
  return (
    <div className="mt-2 grid gap-6 rounded-xl border border-gray-200 bg-white p-4 lg:grid-cols-3">
      <StatusChart
        title="Size"
        kind="line"
        series={series('Size', 'bytes', trends.size)}
        start={start}
        end={checkedAt}
        format={formatBytes}
      />
      <StatusChart
        title="Transactions a day"
        kind="bar"
        series={series('Transactions', '', trends.transactionsPerDay)}
        start={start}
        end={checkedAt}
        format={formatCount}
      />
      <StatusChart
        title="Busy time a day"
        kind="bar"
        series={series('Busy time', 'ms', trends.busyMsPerDay)}
        start={start}
        end={checkedAt}
        format={formatDuration}
      />
    </div>
  );
}

/** The database's current figures and its daily trends. */
export function DatabasePanel({
  database,
  checkedAt,
}: {
  database: DatabaseSection;
  checkedAt: string;
}): JSX.Element {
  const { status, trends } = database;
  return (
    <section>
      <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-gray-500">Database</h2>
      <div className="space-y-6">
        {status.ok ? (
          <>
            <Figures status={status.data} />
            <QueriesTable status={status.data} />
            <TablesTable status={status.data} />
          </>
        ) : (
          <p className="text-sm text-red-700">{status.message}</p>
        )}
        <div className="min-w-0">
          <h3 className="text-sm font-medium text-gray-900">Last 90 days</h3>
          {trends.ok ? (
            <TrendCharts trends={trends.data} checkedAt={checkedAt} />
          ) : (
            <p className="mt-2 text-sm text-red-700">{trends.message}</p>
          )}
        </div>
      </div>
    </section>
  );
}
