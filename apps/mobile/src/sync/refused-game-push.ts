import { isGameImportedRejection } from '@baseball/shared';
import type { ClockHeldEvent, ClockHoldPushResult } from './clock-hold';

/** Postgres insufficient_privilege: what an RLS WITH CHECK refusal returns. */
const ROW_LEVEL_SECURITY_REFUSAL = '42501';

export interface RefusedGamePushResult extends ClockHoldPushResult {
  /** Games whose events the server refused under RLS; keep them unsynced. */
  refusedGameIds: string[];
  /** Games the server refused because their book was imported; keep them unsynced. */
  importedGameIds: string[];
}

/**
 * Pushes events so that one game the account can no longer score (a deleted
 * game, a team it left, a role it lost) doesn't block every other game.
 *
 * Postgres refuses the whole bulk upsert when one row fails RLS, so before
 * this a single such event failed every sync cycle: nothing else uploaded,
 * lineups and messages included, and the cycle never recovered. Now, when
 * the bulk push is refused under RLS (or because a coach imported its book from GameChanger), each game's events are pushed on their
 * own and the refused games are returned for the caller to hold back. Their
 * rows are not dropped here: they stay unsynced and are offered again every
 * cycle while they are on the device, so a coach given access back uploads
 * them. (Deletion reconciliation still removes a game, and its events, once
 * it is gone from the account's view, as it always has.) Any other failure is
 * returned as before.
 */
export async function pushEventsIsolatingRefusedGames<T extends { game_id: string }>(
  events: readonly T[],
  push: (rows: T[]) => Promise<ClockHoldPushResult>,
): Promise<RefusedGamePushResult> {
  const first = await push([...events]);
  if (first.error?.code !== ROW_LEVEL_SECURITY_REFUSAL && !isGameImportedRejection(first.error)) {
    return { ...first, refusedGameIds: [], importedGameIds: [] };
  }

  const eventsByGame = new Map<string, T[]>();
  for (const event of events) {
    const gameEvents = eventsByGame.get(event.game_id) ?? [];
    gameEvents.push(event);
    eventsByGame.set(event.game_id, gameEvents);
  }

  const held: ClockHeldEvent[] = [];
  const refusedGameIds: string[] = [];
  const importedGameIds: string[] = [];
  for (const [gameId, gameEvents] of eventsByGame) {
    const result = await push(gameEvents);
    held.push(...result.held);
    if (!result.error) continue;
    if (result.error.code === ROW_LEVEL_SECURITY_REFUSAL) {
      refusedGameIds.push(gameId);
      continue;
    }
    if (isGameImportedRejection(result.error)) {
      importedGameIds.push(gameId);
      continue;
    }
    return { held, error: result.error, refusedGameIds, importedGameIds };
  }
  return { held, error: null, refusedGameIds, importedGameIds };
}
