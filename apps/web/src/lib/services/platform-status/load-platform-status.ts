import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { readMemorySample, type MemorySample } from '@/lib/errors/memory-watch';
import { reportError } from '@/lib/errors/report-error';
import { loadJobHealth, type JobHealth } from '../errors/load-job-health';
import { authorizePlatformAdmin } from '../organizations/authorize';
import { serviceOk, type ServiceResult } from '../result';
import { loadDatabaseSection, type DatabaseSection } from './load-database-status';
import { loadRenderStatus, type RenderSection } from './load-render-status';
import { parsePeriod, periodWindow } from './period';
import { databaseTile, memoryTile, processMemoryTile, serverTile } from './status-levels';
import type { StatusPeriod, StatusTile } from './types';

const READ_TIMEOUT_MS = 5000;
const DAY_MS = 24 * 60 * 60_000;

export interface PlatformStatus {
  checkedAt: string;
  period: StatusPeriod;
  tiles: {
    server: StatusTile;
    memory: StatusTile;
    database: StatusTile;
    errors: { count: number | null };
  };
  render: RenderSection;
  database: DatabaseSection;
  jobs: JobHealth[];
}

/** Error log rows of the last 24 hours, null when they couldn't be counted. */
async function countRecentErrors(
  db: SupabaseClient,
  actorUserId: string,
  now: Date,
): Promise<number | null> {
  try {
    const { count, error } = await db
      .from('app_error_log')
      .select('id', { count: 'exact', head: true })
      .gte('occurred_at', new Date(now.getTime() - DAY_MS).toISOString())
      .abortSignal(AbortSignal.timeout(READ_TIMEOUT_MS));
    if (error) throw error;
    if (count === null) throw new Error('No count returned');
    return count;
  } catch (error) {
    const message = (error as { message?: unknown } | null)?.message;
    reportError('admin.status', new Error(`Error count read failed: ${String(message)}`), {
      userId: actorUserId,
    });
    return null;
  }
}

async function loadJobs(db: SupabaseClient, actorUserId: string): Promise<JobHealth[]> {
  try {
    return await loadJobHealth(db, actorUserId, AbortSignal.timeout(READ_TIMEOUT_MS));
  } catch (error) {
    const message = (error as { message?: unknown } | null)?.message;
    reportError('admin.status', new Error(`Job health read failed: ${String(message)}`), {
      userId: actorUserId,
    });
    return [];
  }
}

function serverStatusTile(render: RenderSection, uptimeSec: number, now: Date): StatusTile {
  let suspended: boolean | null = null;
  let failedAt: string | null = null;

  if (render.connected) {
    const { service, lastFailureAt } = render.status;
    if (service.ok && lastFailureAt.ok) {
      suspended = service.data.suspended;
      failedAt = lastFailureAt.data;
    } else if (service.ok && service.data.suspended) {
      // Suspended is known on its own; Running would also need the failure check.
      suspended = true;
    }
  }

  return serverTile({ suspended, failedAt, uptimeSec, now });
}

/** This process's own heap stands in only when Render isn't connected. */
function memoryStatusTile(render: RenderSection, sample: MemorySample, now: Date): StatusTile {
  if (!render.connected) return processMemoryTile(sample);
  const { memory, memoryLimit } = render.status;
  return memoryTile(memory.ok ? memory.data : [], memoryLimit.ok ? memoryLimit.data : [], now);
}

export async function loadPlatformStatus(
  db: SupabaseClient,
  actorUserId: string,
  input: { period?: string | string[] },
): Promise<ServiceResult<PlatformStatus>> {
  const admin = await authorizePlatformAdmin(db, actorUserId);
  if (!admin.ok) return admin;

  const now = new Date();
  const period = parsePeriod(input.period);

  // Before the other reads, which would slow its timing query.
  const database = await loadDatabaseSection(db, now);
  const [render, jobs, errorCount] = await Promise.all([
    loadRenderStatus(periodWindow(period, now), now),
    loadJobs(db, actorUserId),
    countRecentErrors(db, actorUserId, now),
  ]);

  const sample = readMemorySample();
  const status = database.status.ok ? database.status.data : null;

  return serviceOk({
    checkedAt: now.toISOString(),
    period,
    tiles: {
      server: serverStatusTile(render, sample.uptimeSec, now),
      memory: memoryStatusTile(render, sample, now),
      database: databaseTile({
        responseMs: database.responseMs,
        connections: status?.connections.total ?? null,
        maxConnections: status?.maxConnections ?? null,
      }),
      errors: { count: errorCount },
    },
    render,
    database,
    jobs,
  });
}
