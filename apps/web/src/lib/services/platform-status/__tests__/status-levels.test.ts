import { databaseTile, memoryTile, processMemoryTile, serverTile } from '../status-levels';
import type { MetricSeries } from '../types';

const now = new Date('2026-12-24T14:00:00.000Z');
const MB = 1024 * 1024;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();

/** A series whose newest point is `ageMs` old, with `gapMs` between points. */
function series(
  values: (number | null)[],
  { label = 'a', unit = 'bytes', ageMs = 0, gapMs = MINUTE } = {},
): MetricSeries {
  return {
    label,
    unit,
    points: values.map((value, i) => ({ at: ago(ageMs + (values.length - 1 - i) * gapMs), value })),
  };
}

describe('memoryTile', () => {
  const limit = [series([1000, 1000])];

  it.each([
    [799, 'ok', '79% of limit'],
    [800, 'warning', '80% of limit'],
    [899, 'warning', '89% of limit'],
    [900, 'critical', '90% of limit'],
  ])('rates %d of 1000 as %s', (used, level, value) => {
    expect(memoryTile([series([100, used])], limit, now)).toMatchObject({ level, value });
  });

  it('compares unrounded and shows the percentage rounded down', () => {
    expect(memoryTile([series([799.99])], limit, now)).toMatchObject({
      level: 'ok',
      value: '79% of limit',
    });
  });

  it('shows the memory and its limit in the detail', () => {
    const tile = memoryTile([series([312 * MB])], [series([512 * MB])], now);
    expect(tile).toEqual({ level: 'ok', value: '60% of limit', detail: '312 MB of 512 MB' });
  });

  it('takes the highest instance', () => {
    const memory = [series([100], { label: 'a' }), series([950], { label: 'b' })];
    expect(memoryTile(memory, limit, now)).toMatchObject({
      level: 'critical',
      value: '95% of limit',
    });
  });

  it('compares each instance with the limit of the same label', () => {
    const memory = [series([450], { label: 'a' }), series([600], { label: 'b' })];
    const limits = [series([500], { label: 'a' }), series([2000], { label: 'b' })];
    expect(memoryTile(memory, limits, now)).toMatchObject({
      level: 'critical',
      value: '90% of limit',
    });
  });

  it('uses the smallest limit when no label matches', () => {
    const limits = [series([2000], { label: 'x' }), series([1000], { label: 'y' })];
    expect(memoryTile([series([850])], limits, now)).toMatchObject({ value: '85% of limit' });
  });

  it('reads the newest point that has a value', () => {
    expect(memoryTile([series([850, null])], limit, now)).toMatchObject({ value: '85% of limit' });
  });

  it.each([
    [MINUTE, 15 * MINUTE],
    [15 * MINUTE, 30 * MINUTE],
    [HOUR, 2 * HOUR],
  ])('with points %d ms apart, goes stale after %d ms', (gapMs, limitMs) => {
    const at = (ageMs: number) => memoryTile([series([500, 500], { gapMs, ageMs })], limit, now);
    expect(at(limitMs)).toMatchObject({ level: 'ok' });
    expect(at(limitMs + 1)).toMatchObject({ level: 'unknown', value: 'Unknown' });
  });

  it('does not let a hole in the series stretch the stale limit', () => {
    const points = [80, 79, 20].map((age) => ({ at: ago(age * MINUTE), value: 500 }));
    const memory = [{ label: 'a', unit: 'bytes', points }];
    expect(memoryTile(memory, limit, now)).toMatchObject({ level: 'unknown', value: 'Unknown' });
  });

  it('is unknown when one live instance has no usable limit and the others are fine', () => {
    const memory = [series([100], { label: 'a' }), series([900], { label: 'b' })];
    const limits = [series([1000], { label: 'a' }), series([null], { label: 'b' })];
    expect(memoryTile(memory, limits, now)).toEqual({
      level: 'unknown',
      value: '900 B',
      detail: 'No recent limit to compare with',
    });
  });

  it.each([
    [850, 'warning'],
    [950, 'critical'],
  ])('keeps %d of 1000 as %s beside an instance with no usable limit', (used, level) => {
    const memory = [series([used], { label: 'a' }), series([900], { label: 'b' })];
    const limits = [series([1000], { label: 'a' }), series([null], { label: 'b' })];
    expect(memoryTile(memory, limits, now)).toMatchObject({ level });
  });

  it('does not compare with a stale limit', () => {
    const at = (ageMs: number) =>
      memoryTile([series([700])], [series([2000, 2000], { ageMs })], now);
    expect(at(15 * MINUTE)).toMatchObject({ level: 'ok', value: '35% of limit' });
    expect(at(45 * MINUTE)).toMatchObject({
      level: 'unknown',
      value: '700 B',
      detail: 'No recent limit to compare with',
    });
  });

  it('goes stale when only empty points are recent', () => {
    const memory = [series([500, ...Array<null>(20).fill(null)])];
    expect(memoryTile(memory, limit, now)).toMatchObject({ level: 'unknown', value: 'Unknown' });
  });

  it('ignores an instance that stopped reporting', () => {
    const memory = [series([950], { label: 'old', ageMs: HOUR }), series([500], { label: 'new' })];
    expect(memoryTile(memory, limit, now)).toMatchObject({ level: 'ok', value: '50% of limit' });
  });

  it('counts a sample with an unreadable time as stale', () => {
    const at = (...times: string[]) => [
      { label: 'a', unit: 'bytes', points: times.map((time) => ({ at: time, value: 500 })) },
    ];
    expect(memoryTile(at('not a date'), limit, now)).toMatchObject({
      level: 'unknown',
      value: 'Unknown',
    });
    expect(memoryTile(at('not a date', ago(HOUR)), limit, now)).toMatchObject({
      level: 'unknown',
      value: 'Unknown',
    });
    expect(memoryTile(at('not a date', ago(MINUTE)), limit, now)).toMatchObject({ level: 'ok' });
  });

  it('gives no percentage for different units', () => {
    const tile = memoryTile([series([312 * MB])], [series([0.5], { unit: 'GB' })], now);
    expect(tile).toMatchObject({ level: 'unknown', value: '312 MB' });
    expect(tile.value + tile.detail).not.toContain('%');
  });

  it('compares units without regard to case', () => {
    const tile = memoryTile([series([500], { unit: 'Bytes' })], [series([1000])], now);
    expect(tile).toMatchObject({ level: 'ok', value: '50% of limit' });
  });

  it.each([
    ['a zero limit', [series([0])]],
    ['no limit series', []],
    ['a limit with no value', [series([null])]],
  ])('is unknown with %s', (_name, limits) => {
    const tile = memoryTile([series([500])], limits, now);
    expect(tile).toMatchObject({ level: 'unknown', value: '500 B' });
  });

  it.each([
    ['no series', []],
    ['a series with no points', [series([])]],
    ['a series with no values', [series([null, null])]],
  ])('is unknown with %s', (_name, memory) => {
    expect(memoryTile(memory, limit, now)).toMatchObject({ level: 'unknown', value: 'Unknown' });
  });
});

describe('processMemoryTile', () => {
  it.each([
    [799, 'ok', '79% of limit'],
    [800, 'warning', '80% of limit'],
    [899, 'warning', '89% of limit'],
    [900, 'critical', '90% of limit'],
  ])('rates %d of 1000 as %s', (heapUsed, level, value) => {
    expect(processMemoryTile({ heapUsed, heapLimit: 1000 })).toEqual({
      level,
      value,
      detail: 'This server process, JavaScript heap',
    });
  });

  it('is unknown without a limit', () => {
    expect(processMemoryTile({ heapUsed: 500, heapLimit: 0 })).toMatchObject({
      level: 'unknown',
      value: 'Unknown',
    });
  });
});

describe('serverTile', () => {
  const running = { suspended: false, failedAt: null, uptimeSec: 187_200, now };

  it('is running with its uptime', () => {
    expect(serverTile(running)).toEqual({ level: 'ok', value: 'Running', detail: 'up 2d 4h' });
  });

  it('is critical when suspended', () => {
    expect(serverTile({ ...running, suspended: true })).toMatchObject({
      level: 'critical',
      value: 'Suspended',
    });
  });

  it('is unknown when the state could not be read', () => {
    expect(serverTile({ ...running, suspended: null })).toMatchObject({
      level: 'unknown',
      value: 'Unknown',
    });
  });

  it('warns about a failure in the last 24 hours only', () => {
    const failed = (ageMs: number) => serverTile({ ...running, failedAt: ago(ageMs) });
    expect(failed(23 * HOUR + 59 * MINUTE)).toMatchObject({
      level: 'warning',
      value: 'Failed recently',
    });
    expect(failed(24 * HOUR + MINUTE)).toMatchObject({ level: 'ok', value: 'Running' });
  });

  it('is unknown when the failure time cannot be read', () => {
    expect(serverTile({ ...running, failedAt: 'not a date' })).toMatchObject({
      level: 'unknown',
      value: 'Unknown',
    });
  });

  it('shows short uptimes in hours and minutes', () => {
    expect(serverTile({ ...running, uptimeSec: 3 * 3600 + 120 }).detail).toBe('up 3h 2m');
    expect(serverTile({ ...running, uptimeSec: 59 }).detail).toBe('up 0m');
  });
});

describe('databaseTile', () => {
  const healthy = { responseMs: 20, connections: 14, maxConnections: 60 };

  it('is critical when the query fails', () => {
    expect(databaseTile({ ...healthy, responseMs: null })).toMatchObject({
      level: 'critical',
      value: 'Not answering',
    });
  });

  it('warns over 500 ms', () => {
    expect(databaseTile({ ...healthy, responseMs: 500 })).toMatchObject({ level: 'ok' });
    expect(databaseTile({ ...healthy, responseMs: 501 })).toMatchObject({ level: 'warning' });
  });

  it.each([
    [47, 'ok'],
    [48, 'warning'],
    [54, 'critical'],
  ])('rates %d of 60 connections as %s', (connections, level) => {
    expect(databaseTile({ ...healthy, connections })).toMatchObject({ level });
  });

  it.each([
    ['connections', null, 60],
    ['the connection limit', 14, null],
  ])('is unknown when %s could not be read', (_name, connections, maxConnections) => {
    expect(databaseTile({ responseMs: 20, connections, maxConnections })).toEqual({
      level: 'unknown',
      value: 'Answering',
      detail: '20 ms, connections unknown',
    });
  });

  it('still warns about a slow response when connections are unknown', () => {
    const tile = databaseTile({ responseMs: 600, connections: null, maxConnections: null });
    expect(tile).toEqual({
      level: 'warning',
      value: 'Slow',
      detail: '600 ms, connections unknown',
    });
  });

  it('gives the response time and the connections in the detail', () => {
    expect(databaseTile(healthy)).toEqual({
      level: 'ok',
      value: 'Answering',
      detail: '20 ms, 14 of 60 connections',
    });
  });

  it.each([
    ['a slow response', 600, 14, 'warning', 'Slow'],
    ['many connections', 20, 48, 'warning', 'Many connections'],
    ['nearly full connections', 20, 54, 'critical', 'Connections nearly full'],
    ['nearly full connections over slow', 600, 54, 'critical', 'Connections nearly full'],
    ['slow over many connections', 600, 48, 'warning', 'Slow'],
  ])('words %s', (_name, responseMs, connections, level, value) => {
    expect(databaseTile({ ...healthy, responseMs, connections })).toMatchObject({ level, value });
  });
});
