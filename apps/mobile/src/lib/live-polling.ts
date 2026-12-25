/**
 * The refetch interval for something live (a game, a practice run). It polls
 * at `liveMs` while the thing moves and drops to every 5 minutes once it has
 * stood still, because one abandoned game stays `in_progress` forever and
 * would otherwise keep an open screen polling around the clock. Any change
 * brings the fast pace back.
 */

const MINUTE_MS = 60_000;
/** Standing still this long means a game is abandoned or on a long delay. */
const STALE_AFTER_MS = 30 * MINUTE_MS;
const STALE_REFRESH_MS = 5 * MINUTE_MS;

interface LastChange {
  progress: string;
  changedAt: number;
}

/** Per cached query, so remounting a screen doesn't restart the fast polling. */
const lastChanges = new WeakMap<object, LastChange>();

/**
 * `progress` is whatever moves while the thing is live (a score, an event
 * count), or null when it isn't live, which stops the polling.
 */
export function liveRefetchInterval(
  query: { state: { dataUpdatedAt: number } },
  progress: string | null,
  liveMs: number,
  staleAfterMs: number = STALE_AFTER_MS,
): number | false {
  if (progress === null) {
    lastChanges.delete(query);
    return false;
  }
  let last = lastChanges.get(query);
  if (last?.progress !== progress) {
    // Nothing has loaded yet at 0, so the wait counts from this first look.
    last = { progress, changedAt: query.state.dataUpdatedAt || Date.now() };
    lastChanges.set(query, last);
  }
  return Date.now() - last.changedAt >= staleAfterMs ? STALE_REFRESH_MS : liveMs;
}
