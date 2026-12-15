import { GAME_RESET_EVENT_TYPE } from '../features/scoring/since-last-reset';

/** The fields of a local `game_events` row the lifecycle scan reads. */
export interface LifecycleEventRow {
  eventType: string;
  remoteId: string;
  gameRemoteId: string;
  sequenceNumber: number;
  payload: unknown;
}

/** The event types `reconcileGameLifecycle` loads from the device. */
export const LIFECYCLE_EVENT_TYPES = ['game_start', 'game_end', 'event_voided', GAME_RESET_EVENT_TYPE];

/**
 * Which games the device has started and ended, for `reconcileGameLifecycle`.
 *
 * A voided game_start / game_end doesn't count (undo). Neither does one
 * recorded before the game's last game_reset: the reset put the game back to
 * scheduled, so an old start pulled onto the device must not move it to
 * in_progress again (or an old end finalize it).
 */
export function activeLifecycleEvents<T extends LifecycleEventRow>(events: T[]): {
  startedGames: Set<string>;
  endEventByGame: Map<string, T>;
  /** Which session of each game counts: the sequence number of its last
   *  game_reset, or -1 when it was never reset. A reset starts a new one. */
  sessionByGame: Map<string, number>;
} {
  const voidedIds = new Set<string>();
  const lastResetByGame = new Map<string, number>();
  for (const event of events) {
    if (event.eventType === 'event_voided') {
      const voidedEventId = (event.payload as { voidedEventId?: string } | null)?.voidedEventId;
      if (voidedEventId) voidedIds.add(voidedEventId);
    } else if (event.eventType === GAME_RESET_EVENT_TYPE) {
      const previous = lastResetByGame.get(event.gameRemoteId) ?? -Infinity;
      lastResetByGame.set(event.gameRemoteId, Math.max(previous, event.sequenceNumber));
    }
  }

  const startedGames = new Set<string>();
  const endEventByGame = new Map<string, T>();
  for (const event of events) {
    if (voidedIds.has(event.remoteId)) continue;
    if (event.sequenceNumber < (lastResetByGame.get(event.gameRemoteId) ?? -Infinity)) continue;
    if (event.eventType === 'game_start') startedGames.add(event.gameRemoteId);
    else if (event.eventType === 'game_end') endEventByGame.set(event.gameRemoteId, event);
  }
  const sessionByGame = new Map<string, number>();
  for (const event of events) sessionByGame.set(event.gameRemoteId, lastResetByGame.get(event.gameRemoteId) ?? -1);
  return { startedGames, endEventByGame, sessionByGame };
}
