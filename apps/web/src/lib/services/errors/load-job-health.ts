import type { SupabaseClient } from '@supabase/supabase-js';
import { reportError } from '@/lib/errors/report-error';

export type JobHealth = {
  job: string;
  enabled: boolean | null;
  lastRunAt: string | null;
  lastStatus: number | null;
  lastOk: boolean | null;
  lastSuccessAt: string | null;
  calls24h: number;
  failures24h: number;
};

type JobHealthDbRow = {
  job: string;
  enabled: boolean | null;
  last_run_at: string | null;
  last_status: number | null;
  last_ok: boolean | null;
  last_success_at: string | null;
  calls_24h: number;
  failures_24h: number;
};

function toJobHealth(row: JobHealthDbRow): JobHealth {
  return {
    job: row.job,
    enabled: row.enabled,
    lastRunAt: row.last_run_at,
    lastStatus: row.last_status,
    lastOk: row.last_ok,
    lastSuccessAt: row.last_success_at,
    calls24h: row.calls_24h,
    failures24h: row.failures_24h,
  };
}

/**
 * The scheduled background jobs' health, empty when the lookup fails. The caller authorizes the actor.
 */
export async function loadJobHealth(
  db: SupabaseClient,
  actorUserId: string,
  signal?: AbortSignal,
): Promise<JobHealth[]> {
  const query = db.rpc('admin_job_health');
  const { data, error } = await (signal ? query.abortSignal(signal) : query);
  if (error) {
    reportError('admin.job-health', new Error(error.message), { userId: actorUserId });
    return [];
  }
  return ((data ?? []) as JobHealthDbRow[]).map(toJobHealth);
}
