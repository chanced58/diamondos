import { reportError } from '@/lib/errors/report-error';
import { loadRenderStatus } from '../load-render-status';
import { periodWindow } from '../period';
import type { RenderClient, RenderEvent, RenderResult } from '../render-client';
import type { StatusPeriod } from '../types';

jest.mock('@/lib/errors/report-error', () => ({ reportError: jest.fn() }));

const NOW = new Date('2026-12-24T12:00:00.000Z');
const ok = <T>(data: T): RenderResult<T> => ({ ok: true, data });

const event = (at: string, type = 'server_failed'): RenderEvent => ({
  id: at,
  at,
  type,
  label: type,
  detail: null,
});

function fakeClient(overrides: Partial<RenderClient> = {}): RenderClient {
  return {
    service: jest.fn(async () => ok({ name: 'web', suspended: false, plan: null, region: null })),
    metric: jest.fn(async () => ok([])),
    deploys: jest.fn(async () => ok([])),
    events: jest.fn(async () => ok({ events: [], truncated: false })),
    ...overrides,
  };
}

const eventsOf = (events: RenderEvent[], truncated = false) =>
  jest.fn(async () => ok({ events, truncated }));

async function load(client: RenderClient, period: StatusPeriod = '24h') {
  const section = await loadRenderStatus(periodWindow(period, NOW), NOW, ok(client));
  if (!section.connected) throw new Error('not connected');
  return section.status;
}

beforeEach(() => jest.clearAllMocks());

describe('loadRenderStatus', () => {
  it.each([
    [['RENDER_API_KEY'], "Render isn't connected. Set RENDER_API_KEY on the web service."],
    [
      ['RENDER_API_KEY', 'RENDER_SERVICE_ID'],
      "Render isn't connected. Set RENDER_API_KEY and RENDER_SERVICE_ID on the web service.",
    ],
  ])('names the missing %j without reporting it', async (missing, message) => {
    const section = await loadRenderStatus(periodWindow('24h', NOW), NOW, {
      ok: false,
      reason: 'not_connected',
      missing,
    });

    expect(section).toEqual({ connected: false, message });
    expect(reportError).not.toHaveBeenCalled();
  });

  it('loads every part', async () => {
    const status = await load(fakeClient());

    expect(Object.values(status).every((part) => part.ok)).toBe(true);
    expect(status.lastFailureAt).toEqual({ ok: true, data: null });
    expect(reportError).not.toHaveBeenCalled();
  });

  it.each([
    ['refused', 'Render refused the key.'],
    ['rate_limited', 'Render is limiting requests. Wait a minute, then refresh.'],
    ['timeout', 'Render took too long to answer.'],
    ['failed', "This couldn't be read from Render."],
    ['unexpected_answer', "Render's answer wasn't in the expected form."],
  ] as const)('says what happened when a read is %s', async (reason, message) => {
    const status = await load(fakeClient({ deploys: async () => ({ ok: false, reason }) }));

    expect(status.deploys).toEqual({ ok: false, message });
  });

  it('keeps the other parts when one metric fails, and reports it once', async () => {
    const client = fakeClient({
      metric: async (name) => (name === 'cpu' ? { ok: false, reason: 'timeout' } : ok([])),
    });

    const status = await load(client);

    expect(status.cpu.ok).toBe(false);
    for (const part of [
      status.service,
      status.memory,
      status.memoryLimit,
      status.cpuLimit,
      status.requests,
    ]) {
      expect(part.ok).toBe(true);
    }
    expect(reportError).toHaveBeenCalledTimes(1);
    expect(reportError).toHaveBeenCalledWith(
      'admin.status',
      new Error('Render read failed: timeout (cpu)'),
    );
  });

  it('reports one cause once, naming every part it stopped', async () => {
    const refused = async () => ({ ok: false as const, reason: 'refused' as const });
    const client = { service: refused, metric: refused, deploys: refused, events: refused };

    const status = await load(client, '7d');

    const parts = Object.values(status);
    expect(parts.map((part) => (part.ok ? null : part.message))).toEqual(
      parts.map(() => 'Render refused the key.'),
    );
    expect(reportError).toHaveBeenCalledTimes(1);
    expect(reportError).toHaveBeenCalledWith(
      'admin.status',
      new Error(
        'Render read failed: refused (service, memory, memory-limit, current memory, ' +
          'current memory-limit, cpu, cpu-limit, requests, deploys, events, last failure)',
      ),
    );
  });

  it('reports different causes separately', async () => {
    await load(
      fakeClient({
        service: async () => ({ ok: false, reason: 'timeout' }),
        metric: async (name) =>
          name.startsWith('cpu') ? { ok: false, reason: 'rate_limited' } : ok([]),
      }),
    );

    expect(jest.mocked(reportError).mock.calls).toEqual([
      ['admin.status', new Error('Render read failed: timeout (service)')],
      ['admin.status', new Error('Render read failed: rate_limited (cpu, cpu-limit)')],
    ]);
  });

  it.each(['24h', '7d'] as const)('reads the last hour of memory apart for %s', async (period) => {
    const metric = jest.fn<ReturnType<RenderClient['metric']>, Parameters<RenderClient['metric']>>(
      async (name, { resolutionSeconds }) =>
        ok([{ label: `${name} ${resolutionSeconds}`, unit: 'bytes', points: [] }]),
    );

    const status = await load(fakeClient({ metric }), period);

    const lastHour = periodWindow('1h', NOW);
    const hourly = metric.mock.calls.filter(([, window]) => window.start === lastHour.start);
    expect(hourly).toEqual([
      ['memory', lastHour],
      ['memory-limit', lastHour],
    ]);
    expect(status.memoryNow).toMatchObject({ data: [{ label: 'memory 60' }] });
    expect(status.memoryLimitNow).toMatchObject({ data: [{ label: 'memory-limit 60' }] });
    const { resolutionSeconds } = periodWindow(period, NOW);
    expect(status.memory).toMatchObject({ data: [{ label: `memory ${resolutionSeconds}` }] });
  });

  it('reuses the memory reads of the 1 hour view, and reports them once', async () => {
    const metric = jest.fn<ReturnType<RenderClient['metric']>, Parameters<RenderClient['metric']>>(
      async (name) => (name === 'memory' ? { ok: false, reason: 'timeout' } : ok([])),
    );

    const status = await load(fakeClient({ metric }), '1h');

    expect(metric).toHaveBeenCalledTimes(5);
    expect(status.memoryNow).toEqual(status.memory);
    expect(status.memoryLimitNow).toEqual(status.memoryLimit);
    expect(jest.mocked(reportError).mock.calls).toEqual([
      ['admin.status', new Error('Render read failed: timeout (memory)')],
    ]);
  });

  it('finds the newest server failure of the last 24 hours', async () => {
    const events = eventsOf([
      event('2026-12-24T02:00:00Z'),
      event('2026-12-24T11:00:00Z', 'deploy_ended'),
      event('2026-12-24T09:00:00Z'),
    ]);

    const status = await load(fakeClient({ events }));

    expect(status.lastFailureAt).toEqual({ ok: true, data: '2026-12-24T09:00:00Z' });
    expect(events).toHaveBeenCalledTimes(1);
  });

  it('does not take a failure older than 24 hours for the last one', async () => {
    const events = eventsOf([event('2026-12-23T11:59:00Z')]);

    const status = await load(fakeClient({ events }));

    expect(status.lastFailureAt).toEqual({ ok: true, data: null });
  });

  it.each(['1h', '7d'] as const)('reads the last 24 hours separately for %s', async (period) => {
    const events = jest.fn(async (window: { start: string }) =>
      ok({
        events:
          window.start === periodWindow('24h', NOW).start ? [event('2026-12-24T03:00:00Z')] : [],
        truncated: false,
      }),
    );

    const status = await load(fakeClient({ events }), period);

    expect(events).toHaveBeenCalledTimes(2);
    expect(status.events).toEqual({ ok: true, data: { events: [], truncated: false } });
    expect(status.lastFailureAt).toEqual({ ok: true, data: '2026-12-24T03:00:00Z' });
  });

  it('does not take a failed read of the last 24 hours for no failure', async () => {
    const events: RenderClient['events'] = async (window) =>
      window.start === periodWindow('24h', NOW).start
        ? { ok: false, reason: 'failed' }
        : ok({ events: [], truncated: false });

    const status = await load(fakeClient({ events }), '1h');

    expect(status.events.ok).toBe(true);
    expect(status.lastFailureAt).toEqual({
      ok: false,
      message: "This couldn't be read from Render.",
    });
    expect(reportError).toHaveBeenCalledTimes(1);
    expect(reportError).toHaveBeenCalledWith(
      'admin.status',
      new Error('Render read failed: failed (last failure)'),
    );
  });

  it('reports a failed events read once when it also answers the last failure', async () => {
    const status = await load(
      fakeClient({ events: async () => ({ ok: false, reason: 'refused' }) }),
    );

    expect(status.events.ok).toBe(false);
    expect(status.lastFailureAt).toEqual({ ok: false, message: 'Render refused the key.' });
    expect(reportError).toHaveBeenCalledTimes(1);
  });

  it('does not say there was no failure when the events were cut short', async () => {
    const events = eventsOf([event('2026-12-24T11:00:00Z', 'deploy_ended')], true);

    const status = await load(fakeClient({ events }));

    expect(status.lastFailureAt).toEqual({
      ok: false,
      message: 'There were too many events to check them all for failures.',
    });
  });

  it('keeps a failure found in a list that was cut short', async () => {
    const events = eventsOf([event('2026-12-24T11:00:00Z')], true);

    const status = await load(fakeClient({ events }));

    expect(status.lastFailureAt).toEqual({ ok: true, data: '2026-12-24T11:00:00Z' });
  });
});
