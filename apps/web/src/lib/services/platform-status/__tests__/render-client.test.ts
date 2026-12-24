import { createRenderClient, type RenderClient, type RenderResult } from '../render-client';
import { periodWindow } from '../period';

const KEY = 'rnd_test';
const ENV = { RENDER_API_KEY: KEY, RENDER_SERVICE_ID: 'srv-a' };
const window = periodWindow('24h', new Date('2026-12-24T12:00:00.000Z'));

function respond(body: unknown, status = 200) {
  return jest.fn<Promise<Response>, Parameters<typeof fetch>>(
    async () => new Response(JSON.stringify(body), { status }),
  );
}

function clientWith(
  fetchFn: typeof fetch,
  env: Record<string, string | undefined> = ENV,
): RenderClient {
  const created = createRenderClient(env, fetchFn);
  if (!created.ok) throw new Error(`client not created: ${created.reason}`);
  return created.data;
}

function dataOf<T>(result: RenderResult<T>): T {
  if (!result.ok) throw new Error(`read failed: ${result.reason}`);
  return result.data;
}

const calledUrl = (fetchFn: ReturnType<typeof respond>) =>
  new URL(String(fetchFn.mock.calls[0][0]));

describe('createRenderClient', () => {
  it.each([
    [{ RENDER_SERVICE_ID: 'srv-a' }, ['RENDER_API_KEY']],
    [{ RENDER_API_KEY: KEY }, ['RENDER_SERVICE_ID']],
    [{ RENDER_API_KEY: '  ', RENDER_SERVICE_ID: '' }, ['RENDER_API_KEY', 'RENDER_SERVICE_ID']],
  ])('is not connected when a variable is missing: %j', (env, missing) => {
    const fetchFn = respond({});

    expect(createRenderClient(env, fetchFn)).toEqual({
      ok: false,
      reason: 'not_connected',
      missing,
    });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('sends the trimmed key on an uncached GET with a timeout', async () => {
    const fetchFn = respond({ name: 'web', suspended: 'not_suspended' });

    await clientWith(fetchFn, { ...ENV, RENDER_API_KEY: ` ${KEY}\n` }).service();

    const [url, init] = fetchFn.mock.calls[0];
    expect(String(url)).toBe('https://api.render.com/v1/services/srv-a');
    expect(init?.method).toBe('GET');
    expect(init?.cache).toBe('no-store');
    expect(init?.headers).toMatchObject({ Authorization: 'Bearer rnd_test' });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });
});

describe('service', () => {
  it('reads the name, state, plan and region', async () => {
    const fetchFn = respond({
      id: 'srv-a',
      name: 'web',
      suspended: 'suspended',
      serviceDetails: { plan: 'starter', region: 'oregon', extra: true },
    });

    expect(dataOf(await clientWith(fetchFn).service())).toEqual({
      name: 'web',
      suspended: true,
      plan: 'starter',
      region: 'oregon',
    });
  });

  it('reads a service with no details', async () => {
    const fetchFn = respond({ name: 'web', suspended: 'not_suspended' });

    expect(dataOf(await clientWith(fetchFn).service())).toEqual({
      name: 'web',
      suspended: false,
      plan: null,
      region: null,
    });
  });
});

describe('metric', () => {
  const values = [{ timestamp: '2026-12-24T11:00:00Z', value: 0.25 }];
  const instance = (id: string) => ({
    labels: [{ field: 'instance', value: id }],
    values,
    unit: 'GB',
  });

  it('asks for requests by status code over the window', async () => {
    const fetchFn = respond([]);

    await clientWith(fetchFn).metric('http-requests', window);

    const url = calledUrl(fetchFn);
    expect(url.pathname).toBe('/v1/metrics/http-requests');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      resource: 'srv-a',
      startTime: window.start,
      endTime: window.end,
      resolutionSeconds: '900',
      aggregateBy: 'statusCode',
    });
  });

  it.each(['memory', 'memory-limit', 'cpu', 'cpu-limit'] as const)(
    'does not group %s',
    async (name) => {
      const fetchFn = respond([]);

      await clientWith(fetchFn).metric(name, window);

      expect(calledUrl(fetchFn).pathname).toBe(`/v1/metrics/${name}`);
      expect(calledUrl(fetchFn).searchParams.has('aggregateBy')).toBe(false);
    },
  );

  it('labels one series per instance', async () => {
    const fetchFn = respond([instance('srv-a-1'), instance('srv-a-2')]);

    expect(dataOf(await clientWith(fetchFn).metric('memory', window))).toEqual([
      { label: 'srv-a-1', unit: 'GB', points: [{ at: '2026-12-24T11:00:00Z', value: 0.25 }] },
      { label: 'srv-a-2', unit: 'GB', points: [{ at: '2026-12-24T11:00:00Z', value: 0.25 }] },
    ]);
  });

  it('prefers the status label for requests, else the first label, else All', async () => {
    const labels = [
      [
        { field: 'resource', value: 'srv-a' },
        { field: 'statusCode', value: '500' },
      ],
      [{ field: 'resource', value: 'srv-a' }],
      [],
    ];
    const fetchFn = respond(labels.map((set) => ({ labels: set, values, unit: 'count' })));

    const series = dataOf(await clientWith(fetchFn).metric('http-requests', window));

    expect(series.map((one) => one.label)).toEqual(['500', 'srv-a', 'All']);
  });

  it('prefers the instance label over an earlier one', async () => {
    const labels = [
      { field: 'resource', value: 'srv-a' },
      { field: 'instance', value: 'srv-a-1' },
    ];
    const fetchFn = respond([{ labels, values, unit: 'GB' }]);

    const [series] = dataOf(await clientWith(fetchFn).metric('memory', window));

    expect(series.label).toBe('srv-a-1');
  });

  it('gives no series for an empty answer', async () => {
    expect(dataOf(await clientWith(respond([])).metric('cpu', window))).toEqual([]);
  });
});

describe('failures', () => {
  let logged: jest.SpyInstance[];

  beforeEach(() => {
    logged = (['log', 'info', 'warn', 'error', 'debug'] as const).map((method) =>
      jest.spyOn(console, method).mockImplementation(() => undefined),
    );
  });

  afterEach(() => jest.restoreAllMocks());

  const rejecting = (name: string) =>
    jest.fn(async () => {
      const error = new Error(`boom with ${KEY}`);
      error.name = name;
      throw error;
    });

  it.each([
    ['a 401', respond({ message: KEY }, 401), 'refused'],
    ['a 403', respond({ message: KEY }, 403), 'refused'],
    ['a 429', respond({ message: KEY }, 429), 'rate_limited'],
    ['a 500', respond({ message: KEY }, 500), 'failed'],
    ['a body of the wrong shape', respond({ unexpected: KEY }), 'unexpected_answer'],
    [
      'a body that is not JSON',
      jest.fn(async () => new Response(`<html>${KEY}`)),
      'unexpected_answer',
    ],
    ['a transport error', rejecting('TypeError'), 'failed'],
    ['a timeout', rejecting('TimeoutError'), 'timeout'],
    ['an aborted call', rejecting('AbortError'), 'timeout'],
  ])('reports %s without the key', async (_, fetchFn, reason) => {
    const client = clientWith(fetchFn);

    const results = [
      await client.service(),
      await client.metric('memory', window),
      await client.deploys(),
      await client.events(window),
    ];

    for (const result of results) expect(result).toEqual({ ok: false, reason });
    expect(JSON.stringify(results)).not.toContain(KEY);
    expect(JSON.stringify(logged.map((spy) => spy.mock.calls))).not.toContain(KEY);
  });
});

describe('timestamps', () => {
  const unexpected = { ok: false, reason: 'unexpected_answer' };
  const unreadable = ['1766585000', '2026', '', 'not a date', '2026-13-40T00:00:00Z'];

  it.each(unreadable)('refuses a metric sample at %j', async (timestamp) => {
    const values = [{ timestamp, value: 1 }];
    const fetchFn = respond([{ labels: [], values, unit: 'GB' }]);

    expect(await clientWith(fetchFn).metric('memory', window)).toEqual(unexpected);
  });

  it.each(unreadable)('refuses an event at %j', async (timestamp) => {
    const fetchFn = respond([{ event: { id: 'evt-1', timestamp, type: 'server_failed' } }]);

    expect(await clientWith(fetchFn).events(window)).toEqual(unexpected);
  });

  const deployAt = (times: Record<string, unknown>) =>
    respond([
      { deploy: { id: 'dep-1', status: 'live', createdAt: '2026-12-24T10:00:00Z', ...times } },
    ]);

  it.each(unreadable)('refuses a deploy created at %j', async (createdAt) => {
    expect(await clientWith(deployAt({ createdAt })).deploys()).toEqual(unexpected);
  });

  it.each(['startedAt', 'finishedAt'])('refuses a deploy with an unreadable %s', async (field) => {
    const fetchFn = deployAt({ [field]: 'not a date' });

    expect(await clientWith(fetchFn).deploys()).toEqual(unexpected);
  });

  it('reads an empty start or finish as none', async () => {
    const started = deployAt({ startedAt: '2026-12-24T10:01:00Z', finishedAt: '' });
    const created = deployAt({ startedAt: '', finishedAt: '' });

    expect(dataOf(await clientWith(started).deploys())[0].at).toBe('2026-12-24T10:01:00Z');
    expect(dataOf(await clientWith(created).deploys())[0].at).toBe('2026-12-24T10:00:00Z');
  });
});

describe('deploys', () => {
  const deploy = (overrides: Record<string, unknown>) => ({
    cursor: 'c',
    deploy: {
      id: 'dep-1',
      status: 'live',
      trigger: 'new_commit',
      createdAt: '2026-12-24T10:00:00Z',
      startedAt: '2026-12-24T10:01:00Z',
      finishedAt: '2026-12-24T10:05:00Z',
      ...overrides,
    },
  });

  it('asks for the newest ten', async () => {
    const fetchFn = respond([]);

    await clientWith(fetchFn).deploys();

    expect(calledUrl(fetchFn).pathname).toBe('/v1/services/srv-a/deploys');
    expect(calledUrl(fetchFn).searchParams.get('limit')).toBe('10');
  });

  it('shows the first line of the commit message', async () => {
    const fetchFn = respond([deploy({ commit: { id: 'abc', message: 'Fix login\n\nLong body' } })]);

    expect(dataOf(await clientWith(fetchFn).deploys())).toEqual([
      {
        id: 'dep-1',
        status: 'live',
        trigger: 'new_commit',
        commit: 'Fix login',
        at: '2026-12-24T10:05:00Z',
      },
    ]);
  });

  it('cuts a long commit line to 120 characters', async () => {
    const fetchFn = respond([deploy({ commit: { id: 'abc', message: 'a'.repeat(200) } })]);

    const [read] = dataOf(await clientWith(fetchFn).deploys());

    expect(read.commit).toBe(`${'a'.repeat(119)}…`);
  });

  it('reads a deploy with no commit, trigger or finish', async () => {
    const fetchFn = respond([
      deploy({ finishedAt: undefined, trigger: undefined }),
      deploy({ finishedAt: null, startedAt: null }),
    ]);

    const [started, created] = dataOf(await clientWith(fetchFn).deploys());

    expect(started).toMatchObject({ commit: null, trigger: null, at: '2026-12-24T10:01:00Z' });
    expect(created.at).toBe('2026-12-24T10:00:00Z');
  });
});

describe('events', () => {
  const event = (type: string, details?: unknown) => ({
    cursor: 'c',
    event: { id: 'evt-1', timestamp: '2026-12-24T11:00:00Z', serviceId: 'srv-a', type, details },
  });

  const read = async (body: unknown) => dataOf(await clientWith(respond(body)).events(window));

  it('asks for up to 100 events in the window', async () => {
    const fetchFn = respond([]);

    await clientWith(fetchFn).events(window);

    const url = calledUrl(fetchFn);
    expect(url.pathname).toBe('/v1/services/srv-a/events');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      startTime: window.start,
      endTime: window.end,
      limit: '100',
    });
  });

  it.each([
    [{ reason: { nonZeroExit: 134 } }, 'Exit status 134'],
    [{ reason: { oomKilled: { memoryLimit: '512Mi' } } }, 'Out of memory (limit 512Mi)'],
    [{ reason: 'Health check failed' }, 'Health check failed'],
    [{ reason: { evicted: true } }, null],
    [{}, null],
    [undefined, null],
    [null, null],
  ])('describes a server failure with details %j', async (details, detail) => {
    const { events } = await read([event('server_failed', details)]);

    expect(events).toEqual([
      {
        id: 'evt-1',
        at: '2026-12-24T11:00:00Z',
        type: 'server_failed',
        label: 'Server failed',
        detail,
      },
    ]);
  });

  it('cuts a long reason to 120 characters', async () => {
    const { events } = await read([event('server_failed', { reason: 'a'.repeat(200) })]);

    expect(events[0].detail).toBe(`${'a'.repeat(119)}…`);
  });

  it.each([
    ['deploy_started', 'Deploy started'],
    ['deploy_ended', 'Deploy ended'],
    ['build_ended', 'Build ended'],
    ['server_failed', 'Server failed'],
    ['server_restarted', 'Server restarted'],
    ['server_available', 'Server available'],
    ['server_hardware_failure', 'Server hardware failure'],
  ])('names %s', async (type, label) => {
    const { events } = await read([event(type)]);

    expect(events[0].label).toBe(label);
  });

  it('shows an unknown type by its raw name', async () => {
    const { events, truncated } = await read([event('disk_moved')]);

    expect(events[0].label).toBe('disk_moved');
    expect(truncated).toBe(false);
  });

  it('says when there may be more than 100', async () => {
    const { truncated } = await read(Array.from({ length: 100 }, () => event('deploy_started')));

    expect(truncated).toBe(true);
  });
});
