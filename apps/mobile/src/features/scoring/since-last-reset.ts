/**
 * A game's current session: the events after its last `game_reset`.
 *
 * Resetting a game (web Reset or the app's) never deletes its log —
 * `game_events` is append-only — so it appends a `game_reset` event, and every
 * replay ignores what came before it, as the web scorer and the live viewer
 * do. Without this the phone would replay the old GAME_START of a reset game
 * and treat it as started. Events must be sorted by sequence number.
 */
export const GAME_RESET_EVENT_TYPE = 'game_reset';

export function eventsSinceLastReset<T extends { eventType: string }>(events: T[]): T[] {
  const lastReset = events.map((event) => event.eventType).lastIndexOf(GAME_RESET_EVENT_TYPE);
  return lastReset === -1 ? events : events.slice(lastReset + 1);
}

/**
 * Whether the game's current session has a GAME_START: the scorer's guard
 * against a second start. A start from before the last reset doesn't count,
 * or a game reset on the web could never be started again on the phone.
 */
export function hasStartedSinceLastReset(events: { eventType: string }[]): boolean {
  return eventsSinceLastReset(events).some((event) => event.eventType === 'game_start');
}
