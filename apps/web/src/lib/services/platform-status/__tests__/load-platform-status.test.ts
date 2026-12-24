import { reportError } from '@/lib/errors/report-error';
import { readMemorySample } from '@/lib/errors/memory-watch';
import { loadPlatformStatus } from '../load-platform-status';
import { loadRenderStatus, type RenderSection, type RenderStatus } from '../load-render-status';
import type { RenderClient } from '../render-client';
import type { MetricSeries } from '../types';
import { fakeDb } from './fake-db';

jest.mock('@/lib/errors/report-error', () => ({ reportError: jest.fn() }));
jest.mock('@/lib/errors/memory-watch', () => ({ readMemorySample: jest.fn() }));
jest.mock('../load-render-status', () => ({
  ...jest.requireActual('../load-render-status'),
  loadRenderStatus: jest.fn(),
}));

const ADMIN = '11111111-1111-4111-8111-111111111111';
const NOW = new Date('2026-12-24T12:00:00.000Z');
const MB = 1024 * 1024;

const ok = <T>(data: T) => ({ ok: true as const, data });
const unread = { ok: false as const, message: "This couldn't be read from Render." };

function memorySeries(value: number) {
  return [{ label: 'i-1', unit: 'bytes', points: [{ at: NOW.toISOString(), value }] }];
}

function connected(overrides: Partial<RenderStatus> = {}): RenderSection {
  return {
    connected: true,
    status: {
      service: ok({ name: 'web', suspended: false, plan: null, region: null }),
      memory: ok(memorySeries(256 * MB)),
      memoryLimit: ok(memorySeries(512 * MB)),
      memoryNow: ok(memorySeries(256 * MB)),
      memoryLimitNow: ok(memorySeries(512 * MB)),
      cpu: ok([]),
      cpuLimit: ok([]),
      requests: ok([]),
      deploys: ok([]),
      events: ok({ events: [], truncated: false }),
      lastFailureAt: ok(null),
      ...overrides,
    },
  };
}

const notConnected: RenderSection = { connected: false, message: "Render isn't connected." };
const renderGives = (section: RenderSection) =>
  jest.mocked(loadRenderStatus).mockResolvedValue(section);

async function load(db = fakeDb(), period?: string) {
  const result = await loadPlatformStatus(db.db, ADMIN, { period });
  if (!result.ok) throw new Error(result.error);
  return result.data;
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers({ doNotFake: ['setImmediate', 'performance'] });
  jest.setSystemTime(NOW);
  jest
    .mocked(readMemorySample)
    .mockReturnValue({ heapUsed: 100, heapLimit: 1000, rss: 200, uptimeSec: 3720 });
  renderGives(connected());
});

afterEach(() => jest.useRealTimers());

describe('loadPlatformStatus', () => {
  it('refuses a non-admin before reading anything', async () => {
    const fetchSpy = jest.fn();
    global.fetch = fetchSpy;
    const db = fakeDb({ isAdmin: false });

    const result = await loadPlatformStatus(db.db, ADMIN, {});

    expect(result).toMatchObject({ ok: false, code: 'forbidden' });
    expect(db.rpc).not.toHaveBeenCalled();
    expect(db.from.mock.calls).toEqual([['user_profiles']]);
    expect(loadRenderStatus).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('assembles the page', async () => {
    const status = await load();

    expect(status.checkedAt).toBe(NOW.toISOString());
    expect(status.period).toBe('24h');
    expect(status.tiles.server).toEqual({ level: 'ok', value: 'Running', detail: 'up 1h 2m' });
    expect(status.tiles.memory).toMatchObject({ level: 'ok', value: '50% of limit' });
    expect(status.tiles.database).toMatchObject({ level: 'ok', value: 'Answering' });
    expect(status.tiles.database.detail).toContain('6 of 60 connections');
    expect(status.tiles.errors).toEqual({ count: 3 });
    expect(status.render).toEqual(connected());
    expect(status.database.status.ok).toBe(true);
    expect(status.jobs).toEqual([]);
  });

  it.each([
    ['1h', '1h', '2026-12-24T11:00:00.000Z'],
    ['7d', '7d', '2026-12-17T12:00:00.000Z'],
    ['nonsense', '24h', '2026-12-23T12:00:00.000Z'],
  ])('reads the %s period from one clock', async (asked, period, start) => {
    const status = await load(fakeDb(), asked);

    expect(status.period).toBe(period);
    const [window, now] = jest.mocked(loadRenderStatus).mock.calls[0];
    expect(window).toMatchObject({ start, end: NOW.toISOString() });
    expect(now).toEqual(NOW);
  });

  it('times the database before asking Render, the job list or the error log', async () => {
    const db = fakeDb();
    jest.mocked(loadRenderStatus).mockImplementation(async () => {
      db.log.push('start:render');
      return connected();
    });

    await load(db);

    expect(db.log.slice(0, 2)).toEqual(['start:user_profiles', 'end:user_profiles']);
    expect(db.log.indexOf('start:render')).toBeGreaterThan(1);
  });

  it('counts the last 24 hours of errors, with a time limit', async () => {
    const db = fakeDb();

    await load(db);

    expect(db.calls.app_error_log).toContainEqual(['select', 'id', { count: 'exact', head: true }]);
    expect(db.calls.app_error_log).toContainEqual([
      'gte',
      'occurred_at',
      '2026-12-23T12:00:00.000Z',
    ]);
    for (const name of ['app_error_log', 'admin_job_health']) {
      expect(db.calls[name]).toContainEqual(['abortSignal', expect.any(AbortSignal)]);
    }
  });

  it('falls back to this process without Render', async () => {
    renderGives(notConnected);

    const status = await load();

    expect(status.tiles.server).toEqual({ level: 'unknown', value: 'Unknown', detail: 'up 1h 2m' });
    expect(status.tiles.memory).toEqual({
      level: 'ok',
      value: '10% of limit',
      detail: 'This server process, JavaScript heap',
    });
  });

  it.each([
    ['memory', { memoryNow: unread }],
    ['both memory reads', { memoryNow: unread, memoryLimitNow: unread }],
  ])('leaves memory Unknown when Render is connected but %s failed', async (_name, failed) => {
    renderGives(connected(failed));

    const status = await load();

    expect(status.tiles.memory).toMatchObject({ level: 'unknown', value: 'Unknown' });
  });

  describe.each(['1h', '24h', '7d'])('memory right now, on the %s view', (period) => {
    const MINUTE = 60_000;

    /** Samples at the asked resolution, up to the instance's last one. */
    function instance(
      label: string,
      percent: number,
      stoppedMinutesAgo: number,
      window: { start: string; resolutionSeconds: number },
    ): MetricSeries {
      const points: MetricSeries['points'] = [];
      const last = NOW.getTime() - stoppedMinutesAgo * MINUTE;
      for (let at = last; at >= Date.parse(window.start); at -= window.resolutionSeconds * 1000) {
        points.unshift({ at: new Date(at).toISOString(), value: percent });
      }
      return { label, unit: 'bytes', points };
    }

    function renderHas(...instances: [label: string, percent: number, stopped: number][]) {
      const client: RenderClient = {
        service: async () => ok({ name: 'web', suspended: false, plan: null, region: null }),
        metric: async (name, window) => {
          if (name === 'memory') return ok(instances.map((one) => instance(...one, window)));
          if (name !== 'memory-limit') return ok([]);
          return ok(instances.map(([label, , stopped]) => instance(label, 100, stopped, window)));
        },
        deploys: async () => ok([]),
        events: async () => ok({ events: [], truncated: false }),
      };
      const actual =
        jest.requireActual<typeof import('../load-render-status')>('../load-render-status');
      jest
        .mocked(loadRenderStatus)
        .mockImplementation((window, now) => actual.loadRenderStatus(window, now, ok(client)));
    }

    it('is Unknown for a server that stopped reporting 20 minutes ago', async () => {
      renderHas(['i-1', 50, 20]);

      const status = await load(fakeDb(), period);

      expect(status.tiles.memory).toMatchObject({ level: 'unknown', value: 'Unknown' });
    });

    it('ignores an instance that died at 95% 20 minutes ago beside a live one', async () => {
      renderHas(['dead', 95, 20], ['live', 30, 0]);

      const status = await load(fakeDb(), period);

      expect(status.tiles.memory).toMatchObject({ level: 'ok', value: '30% of limit' });
    });
  });

  it.each([
    ['the failure check failed', { lastFailureAt: unread }],
    ['the service read failed', { service: unread }],
  ])('says the server is Unknown when %s', async (_name, failed) => {
    renderGives(connected(failed));

    const status = await load();

    expect(status.tiles.server).toMatchObject({ level: 'unknown', value: 'Unknown' });
  });

  it('still says Suspended when the failure check failed', async () => {
    renderGives(
      connected({
        service: ok({ name: 'web', suspended: true, plan: null, region: null }),
        lastFailureAt: unread,
      }),
    );

    const status = await load();

    expect(status.tiles.server).toMatchObject({ level: 'critical', value: 'Suspended' });
  });

  it('warns about a recent failure', async () => {
    renderGives(connected({ lastFailureAt: ok('2026-12-24T11:00:00.000Z') }));

    const status = await load();

    expect(status.tiles.server).toMatchObject({ level: 'warning', value: 'Failed recently' });
  });

  it.each([
    ['fails', { error: { message: 'down' } }],
    ['is rejected', { reject: true }],
    ['gives no count', { count: null }],
  ])('has no error count when the count %s', async (_name, errorCount) => {
    const status = await load(fakeDb({ errorCount }));

    expect(status.tiles.errors).toEqual({ count: null });
    expect(reportError).toHaveBeenCalledWith('admin.status', expect.any(Error), { userId: ADMIN });
  });

  it('keeps the database and jobs when a Render section fails', async () => {
    renderGives(connected({ cpu: unread }));
    const jobs = {
      data: [
        {
          job: 'capture-database-status',
          enabled: true,
          last_run_at: null,
          last_status: null,
          last_ok: null,
          last_success_at: null,
          calls_24h: 0,
          failures_24h: 0,
        },
      ],
    };

    const status = await load(fakeDb({ jobs }));

    expect(status.database.status.ok).toBe(true);
    expect(status.database.trends.ok).toBe(true);
    expect(status.jobs).toMatchObject([{ job: 'capture-database-status', calls24h: 0 }]);
  });

  it('loads the rest when the job list is rejected', async () => {
    const status = await load(fakeDb({ jobs: { reject: true } }));

    expect(status.jobs).toEqual([]);
    expect(status.database.status.ok).toBe(true);
    expect(reportError).toHaveBeenCalledWith('admin.status', expect.any(Error), { userId: ADMIN });
  });

  it('says the database is not answering when the test query fails', async () => {
    const status = await load(fakeDb({ ping: { error: { message: 'down' } } }));

    expect(status.tiles.database).toMatchObject({ level: 'critical', value: 'Not answering' });
  });
});
