import type { SupabaseClient } from '@supabase/supabase-js';
import { reportError } from '@/lib/errors/report-error';
import { loadDatabaseSection } from '../load-database-status';
import { fakeDb, rpcBody, snapshotRow } from './fake-db';

jest.mock('@/lib/errors/report-error', () => ({ reportError: jest.fn() }));

const NOW = new Date('2026-12-24T12:00:00.000Z');
const UNREAD = { ok: false, message: 'Could not read the database status.' };

const load = (db: SupabaseClient) => loadDatabaseSection(db, NOW);

beforeEach(() => jest.clearAllMocks());

describe('loadDatabaseSection', () => {
  it('maps the database numbers', async () => {
    const section = await load(fakeDb().db);

    expect(section.status).toEqual({
      ok: true,
      data: {
        sizeBytes: 5000,
        connections: { active: 2, idle: 3, other: 1, total: 6 },
        maxConnections: 60,
        cacheHitPct: 99.5,
        longestActiveSeconds: 1.5,
        lockWaiters: 0,
        queriesSince: '2026-12-01T00:00:00+00:00',
        topQueries: [{ query: 'select $1', calls: 10, meanMs: 1.25, totalMs: 12.5 }],
        largestTables: [{ name: 'game_events', sizeBytes: 4096, rowEstimate: 20, deadRows: 1 }],
      },
    });
    expect(section.responseMs).toEqual(expect.any(Number));
    expect(reportError).not.toHaveBeenCalled();
  });

  it('keeps the figures of a query whose text is hidden', async () => {
    const hidden = { query: null, calls: 10, mean_ms: 1.25, total_ms: 12.5 };
    const section = await load(fakeDb({ status: { data: rpcBody({ top_queries: [hidden] }) } }).db);

    expect(section.status).toMatchObject({
      ok: true,
      data: { topQueries: [{ query: null, calls: 10, meanMs: 1.25, totalMs: 12.5 }] },
    });
  });

  it('accepts bigints sent as strings, and nulls where the database has none', async () => {
    const { db } = fakeDb({
      status: { data: rpcBody({ size_bytes: '5000', cache_hit_pct: null, queries_since: null }) },
      snapshots: { data: [snapshotRow({ size_bytes: '7', transactions: '8' })] },
    });

    const section = await load(db);

    expect(section.status).toMatchObject({
      ok: true,
      data: { sizeBytes: 5000, cacheHitPct: null, queriesSince: null },
    });
    expect(section.trends).toMatchObject({ ok: true, data: { size: [{ value: 7 }] } });
  });

  it.each([
    ['an error', { error: { message: 'rpc down' } }],
    ['a malformed body', { data: { size_bytes: 'lots' } }],
    ['a null number', { data: rpcBody({ size_bytes: null }) }],
    ['a rejected request', { reject: true }],
  ])('keeps the other parts when the status read gives %s', async (_name, status) => {
    const section = await load(fakeDb({ status }).db);

    expect(section.status).toEqual(UNREAD);
    expect(section.responseMs).not.toBeNull();
    expect(section.trends.ok).toBe(true);
    expect(reportError).toHaveBeenCalledTimes(1);
    expect(reportError).toHaveBeenCalledWith('admin.status', expect.any(Error));
  });

  it.each([
    ['an error', { error: { message: 'nope' } }],
    ['a malformed row', { data: [{ captured_on: '2026-12-23' }] }],
    ['a rejected request', { reject: true }],
  ])('keeps the other parts when the snapshot read gives %s', async (_name, snapshots) => {
    const section = await load(fakeDb({ snapshots }).db);

    expect(section.trends).toEqual({ ok: false, message: 'Could not read the database trends.' });
    expect(section.status.ok).toBe(true);
    expect(reportError).toHaveBeenCalledWith('admin.status', expect.any(Error));
  });

  it.each([
    ['fails', { error: { message: 'down' } }],
    ['is rejected', { reject: true }],
  ])('gives no response time when the timing query %s', async (_name, ping) => {
    const section = await load(fakeDb({ ping }).db);

    expect(section.responseMs).toBeNull();
    expect(section.status.ok).toBe(true);
    expect(section.trends.ok).toBe(true);
    expect(reportError).toHaveBeenCalledWith('admin.status', expect.any(Error));
  });

  it('times the query before starting the other reads, each with a time limit', async () => {
    const { db, log } = fakeDb();

    await load(db);

    expect(log).toEqual([
      'start:user_profiles',
      'end:user_profiles',
      'start:admin_database_status',
      'start:database_status_snapshots',
      'end:admin_database_status',
      'end:database_status_snapshots',
    ]);
  });

  it('reads 90 days of snapshots, oldest first', async () => {
    const { db, calls } = fakeDb();

    await load(db);

    expect(calls.database_status_snapshots).toContainEqual(['gte', 'captured_on', '2026-09-25']);
    expect(calls.database_status_snapshots).toContainEqual(['order', 'captured_on']);
    for (const name of ['user_profiles', 'admin_database_status', 'database_status_snapshots']) {
      expect(calls[name]).toContainEqual(['abortSignal', expect.any(AbortSignal)]);
    }
  });
});
