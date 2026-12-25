import { Q, type Database } from '@nozbe/watermelondb';
import type { GameEvent } from '../db/models/GameEvent';

/**
 * How long the periodic sync waits before its next run. Every sync costs the
 * database about 17 requests, so an app left open and idle must slow down,
 * and one whose syncs fail must not keep hitting a struggling server.
 */

const SECOND_MS = 1_000;
const MINUTE_MS = 60 * SECOND_MS;

/** While a game is being scored, or plays wait on the device. */
export const ACTIVE_SYNC_MS = 30 * SECOND_MS;
/** While nothing is happening. */
export const IDLE_SYNC_MS = 5 * MINUTE_MS;
/** A play this recent means its game is still being scored. */
const RECENT_PLAY_MS = 2 * 60 * MINUTE_MS;
/** The wait after the first, second, … failure in a row; the last one repeats. */
const FAILURE_BACKOFF_MS = [30 * SECOND_MS, MINUTE_MS, 2 * MINUTE_MS, 5 * MINUTE_MS];

/** Matches events the server has not acknowledged (see SyncProvider's pending count). */
export const unsyncedEventsClause = () => Q.unsafeSqlExpr(`_status != 'synced'`);

/** Does this device hold unsynced events, or a play from the last 2 hours in any game? */
async function hasActiveScoring(database: Database): Promise<boolean> {
  const events = database.get<GameEvent>('game_events');
  if ((await events.query(unsyncedEventsClause()).fetchCount()) > 0) return true;
  const since = Date.now() - RECENT_PLAY_MS;
  return (await events.query(Q.where('occurred_at', Q.gte(since))).fetchCount()) > 0;
}

/** The wait before the next periodic sync, after `failures` failed syncs in a row. */
export async function nextSyncDelay(database: Database, failures: number): Promise<number> {
  if (failures > 0) return FAILURE_BACKOFF_MS[Math.min(failures, FAILURE_BACKOFF_MS.length) - 1];
  return (await hasActiveScoring(database)) ? ACTIVE_SYNC_MS : IDLE_SYNC_MS;
}
