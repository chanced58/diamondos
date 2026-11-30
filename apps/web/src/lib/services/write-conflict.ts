import { serviceError, type ServiceResult } from './result';

/** Postgres serialization failure and detected deadlock: another write won, nothing was written. */
const CONCURRENT_WRITE_CODES = new Set(['40001', '40P01']);

export const CONCURRENT_WRITE = 'Someone else changed this at the same time. Try again.';

/**
 * The answer when a database function lost to a concurrent write (SQLSTATE
 * 40001 or 40P01): a `conflict` the user can retry, not a failure to report.
 * Null for any other error.
 */
export function concurrentWriteRefusal<T>(error: unknown): ServiceResult<T> | null {
  const code = (error as { code?: unknown } | null)?.code;
  if (typeof code === 'string' && CONCURRENT_WRITE_CODES.has(code)) {
    return serviceError('conflict', CONCURRENT_WRITE);
  }
  return null;
}
