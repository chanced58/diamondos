import { buildDatabaseTrends } from '../database-trends';
import type { DatabaseSnapshot } from '../types';

function snapshot(capturedAt: string, overrides: Partial<DatabaseSnapshot> = {}): DatabaseSnapshot {
  return {
    capturedOn: capturedAt.slice(0, 10),
    capturedAt,
    sizeBytes: 100,
    transactions: 1000,
    activeMs: 500,
    statsReset: '2026-02-20T00:00:00Z',
    ...overrides,
  };
}

const first = snapshot('2026-12-20T00:05:00Z');
const later = (capturedAt: string, overrides: Partial<DatabaseSnapshot> = {}) =>
  snapshot(capturedAt, { sizeBytes: 120, transactions: 1400, activeMs: 800, ...overrides });
const nextDay = later('2026-12-21T00:05:00Z');

describe('buildDatabaseTrends', () => {
  it('dates the difference between two daily snapshots by the earlier one', () => {
    expect(buildDatabaseTrends([nextDay, first])).toEqual({
      since: '2026-12-20',
      size: [
        { at: '2026-12-20', value: 100 },
        { at: '2026-12-21', value: 120 },
      ],
      transactionsPerDay: [{ at: '2026-12-20', value: 400 }],
      busyMsPerDay: [{ at: '2026-12-20', value: 300 }],
    });
  });

  it.each([
    ['20 hours', '2026-12-20T20:05:00Z', 400],
    ['28 hours', '2026-12-21T04:05:00Z', 400],
    ['19 hours', '2026-12-20T19:05:00Z', null],
    ['48 hours (a missed day)', '2026-12-22T00:05:00Z', null],
  ])('handles snapshots %s apart', (_name, capturedAt, value) => {
    const trends = buildDatabaseTrends([first, later(capturedAt)]);
    expect(trends.transactionsPerDay).toEqual([{ at: '2026-12-20', value }]);
  });

  it('leaves a gap across a statistics reset', () => {
    const reset = later('2026-12-21T00:05:00Z', { statsReset: '2026-12-20T12:00:00Z' });
    const trends = buildDatabaseTrends([first, reset]);
    expect(trends.transactionsPerDay).toEqual([{ at: '2026-12-20', value: null }]);
    expect(trends.busyMsPerDay).toEqual([{ at: '2026-12-20', value: null }]);
  });

  it('leaves a gap when a total went down', () => {
    const lower = later('2026-12-21T00:05:00Z', { transactions: 900, activeMs: 400 });
    const trends = buildDatabaseTrends([first, lower]);
    expect(trends.transactionsPerDay).toEqual([{ at: '2026-12-20', value: null }]);
    expect(trends.busyMsPerDay).toEqual([{ at: '2026-12-20', value: null }]);
  });

  it.each([
    [{ transactions: 900 }, null, 300],
    [{ activeMs: 400 }, 400, null],
  ])('blanks only the series whose total went down: %j', (lower, transactions, busyMs) => {
    const trends = buildDatabaseTrends([first, later('2026-12-21T00:05:00Z', lower)]);
    expect(trends.transactionsPerDay).toEqual([{ at: '2026-12-20', value: transactions }]);
    expect(trends.busyMsPerDay).toEqual([{ at: '2026-12-20', value: busyMs }]);
  });

  it('has a size point but no daily values from one snapshot', () => {
    expect(buildDatabaseTrends([first])).toEqual({
      since: '2026-12-20',
      size: [{ at: '2026-12-20', value: 100 }],
      transactionsPerDay: [],
      busyMsPerDay: [],
    });
  });

  it('is empty without snapshots', () => {
    expect(buildDatabaseTrends([])).toEqual({
      since: null,
      size: [],
      transactionsPerDay: [],
      busyMsPerDay: [],
    });
  });
});
