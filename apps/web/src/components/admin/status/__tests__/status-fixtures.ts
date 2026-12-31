import type { PlatformStatus } from '@/lib/services/platform-status/load-platform-status';
import type { RenderStatus } from '@/lib/services/platform-status/load-render-status';
import type { MetricSeries, Section } from '@/lib/services/platform-status/types';

export const CHECKED_AT = '2026-12-24T14:02:10.000Z';
export const REFUSED = 'Render refused the key.';
export const NOT_CONNECTED =
  "Render isn't connected. Set RENDER_API_KEY and RENDER_SERVICE_ID on the web service.";

const MB = 1024 * 1024;
const QUARTER_HOUR_MS = 15 * 60_000;
const DAY_MS = 24 * 60 * 60_000;
const checkedMs = Date.parse(CHECKED_AT);

export const ok = <T>(data: T): Section<T> => ({ ok: true, data });
export const failed = (message: string) => ({ ok: false as const, message });

/** A day of samples, 15 minutes apart, ending at the check. */
export function daySeries(
  label: string,
  unit: string,
  value: (index: number) => number | null,
): MetricSeries {
  return {
    label,
    unit,
    points: Array.from({ length: 96 }, (_, index) => ({
      at: new Date(checkedMs - (95 - index) * QUARTER_HOUR_MS).toISOString(),
      value: value(index),
    })),
  };
}

function dailyPoints(days: number, value: (index: number) => number | null) {
  return Array.from({ length: days }, (_, index) => ({
    at: new Date(checkedMs - (days - index) * DAY_MS).toISOString().slice(0, 10),
    value: value(index),
  }));
}

export function renderStatus(overrides: Partial<RenderStatus> = {}): RenderStatus {
  return {
    service: ok({ name: 'inninglink-web', suspended: false, plan: 'starter', region: 'oregon' }),
    memory: ok([
      daySeries('srv-1-abcde', 'bytes', (index) => (250 + 60 * Math.sin(index / 9)) * MB),
    ]),
    memoryLimit: ok([daySeries('srv-1-abcde', 'bytes', () => 512 * MB)]),
    memoryNow: ok([daySeries('srv-1-abcde', 'bytes', () => 312 * MB)]),
    memoryLimitNow: ok([daySeries('srv-1-abcde', 'bytes', () => 512 * MB)]),
    cpu: ok([daySeries('srv-1-abcde', 'cpu', (index) => 0.2 + 0.1 * Math.sin(index / 5))]),
    cpuLimit: ok([daySeries('srv-1-abcde', 'cpu', () => 0.5)]),
    requests: ok([
      daySeries('200', 'requests', (index) => Math.round(300 + 200 * Math.sin(index / 12))),
      daySeries('404', 'requests', (index) => index % 7),
      daySeries('500', 'requests', (index) => (index === 40 ? 12 : 0)),
    ]),
    deploys: ok([
      {
        id: 'dep-2',
        status: 'live',
        trigger: 'new_commit',
        commit: 'fix(scoring): keep the count after an undo',
        at: '2026-12-24T09:10:00.000Z',
      },
      {
        id: 'dep-1',
        status: 'build_failed',
        trigger: null,
        commit: null,
        at: '2026-12-23T18:00:00.000Z',
      },
    ]),
    events: ok({
      events: [
        {
          id: 'evt-2',
          at: '2026-12-24T09:10:00.000Z',
          type: 'deploy_ended',
          label: 'Deploy ended',
          detail: null,
        },
        {
          id: 'evt-1',
          at: '2026-12-24T03:20:00.000Z',
          type: 'server_failed',
          label: 'Server failed',
          detail: 'Exit status 134',
        },
      ],
      truncated: false,
    }),
    lastFailureAt: ok('2026-12-24T03:20:00.000Z'),
    ...overrides,
  };
}

/** Every Render read failed with one message, as a refused key gives. */
export function refusedStatus(): RenderStatus {
  const parts = Object.keys(renderStatus()).map((part) => [part, failed(REFUSED)]);
  return Object.fromEntries(parts) as RenderStatus;
}

export function platformStatus(overrides: Partial<PlatformStatus> = {}): PlatformStatus {
  return {
    checkedAt: CHECKED_AT,
    period: '24h',
    tiles: {
      server: { level: 'warning', value: 'Failed recently', detail: 'up 10h 41m' },
      memory: { level: 'ok', value: '61% of limit', detail: '312 MB of 512 MB' },
      database: { level: 'critical', value: 'Connections nearly full', detail: '18 ms' },
      errors: { count: 3 },
    },
    render: { connected: true, status: renderStatus() },
    database: {
      responseMs: 18,
      status: ok({
        sizeBytes: 70 * MB,
        connections: { active: 3, idle: 10, other: 1, total: 14 },
        maxConnections: 60,
        cacheHitPct: 99.98,
        longestActiveSeconds: 0,
        lockWaiters: 0,
        queriesSince: '2026-02-20T08:00:00+00:00',
        topQueries: [
          {
            query: 'select "id", "payload" from "public"."game_events" where "game_id" = $1',
            calls: 1234567,
            meanMs: 1.234,
            totalMs: 1523456,
          },
          { query: 'select <b>name</b> from "teams"', calls: 20, meanMs: 40, totalMs: 800 },
          { query: 'select <b>name</b> from "teams"', calls: 10, meanMs: 30, totalMs: 300 },
        ],
        largestTables: [
          { name: 'game_events', sizeBytes: 21 * MB, rowEstimate: 48210, deadRows: 112 },
          { name: 'job_runs', sizeBytes: 3 * MB, rowEstimate: 9100, deadRows: 0 },
        ],
      }),
      trends: ok({
        since: '2026-11-14',
        size: dailyPoints(40, (index) => (50 + index / 2) * MB),
        transactionsPerDay: dailyPoints(39, (index) =>
          Math.round(40000 + 9000 * Math.sin(index / 3)),
        ),
        busyMsPerDay: dailyPoints(39, (index) => (index === 20 ? null : 90000 + 3000 * index)),
      }),
    },
    jobs: [
      {
        job: 'rebuild-league-snapshots',
        enabled: true,
        lastRunAt: '2026-12-24T12:00:01.000Z',
        lastStatus: 200,
        lastOk: true,
        lastSuccessAt: '2026-12-24T12:00:01.000Z',
        calls24h: 4,
        failures24h: 0,
      },
    ],
    ...overrides,
  };
}
