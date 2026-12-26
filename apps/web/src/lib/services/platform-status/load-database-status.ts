import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { reportError } from '@/lib/errors/report-error';
import { buildDatabaseTrends } from './database-trends';
import { DAY_MS, errorMessage, READ_TIMEOUT_MS } from './shared';
import type { DatabaseSnapshot, DatabaseTrends, Section } from './types';

const TREND_DAYS = 90;

export interface DatabaseStatus {
  sizeBytes: number;
  connections: { active: number; idle: number; other: number; total: number };
  maxConnections: number;
  cacheHitPct: number | null;
  longestActiveSeconds: number;
  lockWaiters: number;
  queriesSince: string | null;
  /** `query` is null when its text may hold values. */
  topQueries: { query: string | null; calls: number; meanMs: number; totalMs: number }[];
  largestTables: { name: string; sizeBytes: number; rowEstimate: number; deadRows: number }[];
}

export interface DatabaseSection {
  responseMs: number | null;
  status: Section<DatabaseStatus>;
  trends: Section<DatabaseTrends>;
}

/** A number, or the string a Postgres bigint can arrive as. Null is refused, not read as 0. */
const numeric = z.union([
  z.number(),
  z
    .string()
    .regex(/^-?\d+(\.\d+)?$/)
    .transform(Number),
]);

const statusSchema = z
  .object({
    size_bytes: numeric,
    connections: z.object({ active: numeric, idle: numeric, other: numeric, total: numeric }),
    max_connections: numeric,
    cache_hit_pct: numeric.nullable(),
    longest_active_seconds: numeric,
    lock_waiters: numeric,
    queries_since: z.string().nullable(),
    top_queries: z.array(
      z.object({
        query: z.string().nullable(),
        calls: numeric,
        mean_ms: numeric,
        total_ms: numeric,
      }),
    ),
    largest_tables: z.array(
      z.object({
        name: z.string(),
        size_bytes: numeric,
        row_estimate: numeric,
        dead_rows: numeric,
      }),
    ),
  })
  .transform(
    (row): DatabaseStatus => ({
      sizeBytes: row.size_bytes,
      connections: row.connections,
      maxConnections: row.max_connections,
      cacheHitPct: row.cache_hit_pct,
      longestActiveSeconds: row.longest_active_seconds,
      lockWaiters: row.lock_waiters,
      queriesSince: row.queries_since,
      topQueries: row.top_queries.map((query) => ({
        query: query.query,
        calls: query.calls,
        meanMs: query.mean_ms,
        totalMs: query.total_ms,
      })),
      largestTables: row.largest_tables.map((table) => ({
        name: table.name,
        sizeBytes: table.size_bytes,
        rowEstimate: table.row_estimate,
        deadRows: table.dead_rows,
      })),
    }),
  );

const snapshotsSchema = z.array(
  z
    .object({
      captured_on: z.string(),
      captured_at: z.string(),
      size_bytes: numeric,
      transactions: numeric,
      active_ms: numeric,
      stats_reset: z.string().nullable(),
    })
    .transform(
      (row): DatabaseSnapshot => ({
        capturedOn: row.captured_on,
        capturedAt: row.captured_at,
        sizeBytes: row.size_bytes,
        transactions: row.transactions,
        activeMs: row.active_ms,
        statsReset: row.stats_reset,
      }),
    ),
);

function reportReadFailure(part: string, reason: unknown): void {
  reportError('admin.status', new Error(`Database ${part} read failed: ${errorMessage(reason)}`));
}

/** One read's parsed body. A returned error, a rejected request and a bad body all fail alike. */
async function readSection<S extends z.ZodTypeAny>(
  part: string,
  read: () => PromiseLike<{ data: unknown; error: { message: string } | null }>,
  schema: S,
): Promise<Section<z.output<S>>> {
  const message = `Could not read the database ${part}.`;
  try {
    const { data, error } = await read();
    if (error) throw error;
    return { ok: true, data: schema.parse(data) };
  } catch (error) {
    reportReadFailure(part, error);
    return { ok: false, message };
  }
}

/** How long a one-row read takes, null when it fails. */
async function timeQuery(db: SupabaseClient): Promise<number | null> {
  const started = performance.now();
  try {
    const { error } = await db
      .from('user_profiles')
      .select('id')
      .limit(1)
      .abortSignal(AbortSignal.timeout(READ_TIMEOUT_MS));
    if (error) throw error;
    return Math.round(performance.now() - started);
  } catch (error) {
    reportReadFailure('response time', error);
    return null;
  }
}

export async function loadDatabaseSection(db: SupabaseClient, now: Date): Promise<DatabaseSection> {
  // Timed alone, so the reads below don't slow it.
  const responseMs = await timeQuery(db);
  const since = new Date(now.getTime() - TREND_DAYS * DAY_MS).toISOString().slice(0, 10);

  const [status, snapshots] = await Promise.all([
    readSection(
      'status',
      () => db.rpc('admin_database_status').abortSignal(AbortSignal.timeout(READ_TIMEOUT_MS)),
      statusSchema,
    ),
    readSection(
      'trends',
      () =>
        db
          .from('database_status_snapshots')
          .select('captured_on, captured_at, size_bytes, transactions, active_ms, stats_reset')
          .gte('captured_on', since)
          .order('captured_on')
          .abortSignal(AbortSignal.timeout(READ_TIMEOUT_MS)),
      snapshotsSchema,
    ),
  ]);

  return {
    responseMs,
    status,
    trends: snapshots.ok ? { ok: true, data: buildDatabaseTrends(snapshots.data) } : snapshots,
  };
}
