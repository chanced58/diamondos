import type { SupabaseClient } from '@supabase/supabase-js';

type Reply = {
  data?: unknown;
  error?: { message: string };
  count?: number | null;
  reject?: boolean;
};

export function rpcBody(overrides: Record<string, unknown> = {}) {
  return {
    size_bytes: 5000,
    connections: { active: 2, idle: 3, other: 1, total: 6 },
    max_connections: 60,
    cache_hit_pct: 99.5,
    longest_active_seconds: 1.5,
    lock_waiters: 0,
    queries_since: '2026-12-01T00:00:00+00:00',
    top_queries: [{ query: 'select $1', calls: 10, mean_ms: 1.25, total_ms: 12.5 }],
    largest_tables: [{ name: 'game_events', size_bytes: 4096, row_estimate: 20, dead_rows: 1 }],
    ...overrides,
  };
}

export function snapshotRow(overrides: Record<string, unknown> = {}) {
  return {
    captured_on: '2026-12-23',
    captured_at: '2026-12-23T00:05:00+00:00',
    size_bytes: 4000,
    transactions: 100,
    active_ms: 12.5,
    stats_reset: null,
    ...overrides,
  };
}

export interface FakeDbOptions {
  isAdmin?: boolean;
  ping?: Reply;
  status?: Reply;
  snapshots?: Reply;
  errorCount?: Reply;
  jobs?: Reply;
}

/**
 * The reads of the platform status page. `calls` holds each read's builder calls and `log` the order
 * reads started and ended, both under the table or function name (the admin check is `profile`).
 */
export function fakeDb(options: FakeDbOptions = {}) {
  const calls: Record<string, unknown[][]> = {};
  const log: string[] = [];

  function read(name: string, reply: () => Reply) {
    const recorded = (calls[name] ??= []);
    const query: Record<string, unknown> = {};
    for (const method of ['select', 'eq', 'gte', 'order', 'limit', 'abortSignal']) {
      query[method] = (...args: unknown[]) => {
        recorded.push([method, ...args]);
        return query;
      };
    }
    query.maybeSingle = () =>
      Promise.resolve({ data: { is_platform_admin: options.isAdmin ?? true }, error: null });
    query.then = (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) => {
      log.push(`start:${name}`);
      const { reject: rejects, data = null, error = null, count = null } = reply();
      const settled = new Promise((done, fail) => {
        setImmediate(() => {
          log.push(`end:${name}`);
          if (rejects) fail(new Error('aborted'));
          else done({ data, error, count });
        });
      });
      return settled.then(resolve, reject);
    };
    return query;
  }

  const db = {
    from: jest.fn((table: string) => {
      if (table === 'user_profiles') {
        return read(table, () => options.ping ?? { data: [{ id: 'u1' }] });
      }
      if (table === 'database_status_snapshots') {
        return read(table, () => options.snapshots ?? { data: [snapshotRow()] });
      }
      if (table === 'app_error_log') return read(table, () => options.errorCount ?? { count: 3 });
      throw new Error(`Unexpected table ${table}`);
    }),
    rpc: jest.fn((name: string) => {
      if (name === 'admin_database_status') {
        return read(name, () => options.status ?? { data: rpcBody() });
      }
      if (name === 'admin_job_health') return read(name, () => options.jobs ?? { data: [] });
      throw new Error(`Unexpected function ${name}`);
    }),
  };

  return { db: db as unknown as SupabaseClient, from: db.from, rpc: db.rpc, calls, log };
}
