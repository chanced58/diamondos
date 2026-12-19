import { EventType, type GameEvent, type PitchingChangePayload } from '@baseball/shared';

/**
 * `startingPosition` is the abbreviation the web lineup editor writes ('P') or
 * the player_position enum value the mobile start wizard writes ('pitcher').
 */
function isPitcherPosition(position: string | null | undefined): boolean {
  const normalized = position?.trim().toLowerCase();
  return normalized === 'p' || normalized === 'pitcher';
}

/**
 * The other team's pitcher right now: their starter, replaced by the latest
 * pitching change recorded for their side (`isOpponentChange`).
 *
 * Their starter is the one GAME_START records on their side (home pitches the
 * top, so it is `homeLineupPitcherId` when we are away): the start wizard and
 * the web start both require it. Games started before that requirement may
 * not carry it, so the opponent lineup's P stands in.
 *
 * Unlike gameState.currentPitcherId — which INNING_CHANGE resets — this
 * persists across innings. Pass the events the scorer already treats as live
 * (voided and reverted ones removed), so a voided change doesn't count. Null
 * when nothing says who is pitching, in which case events carry no
 * opponentPitcherId.
 */
export function currentOpponentPitcherId(
  opponentSlots: ReadonlyArray<{ opponentPlayerRemoteId: string; startingPosition: string | null }>,
  events: readonly GameEvent[],
  weAreHome: boolean,
): string | null {
  let pitcherId =
    gameStartOpponentPitcherId(events, weAreHome) ??
    opponentSlots.find((slot) => isPitcherPosition(slot.startingPosition))?.opponentPlayerRemoteId ??
    null;

  const changes = events
    .filter((event) => event.eventType === EventType.PITCHING_CHANGE)
    .sort((a, b) => a.sequenceNumber - b.sequenceNumber);
  for (const change of changes) {
    const payload = change.payload as Partial<PitchingChangePayload>;
    if (payload.isOpponentChange && payload.newPitcherId) pitcherId = payload.newPitcherId;
  }
  return pitcherId;
}

/** The opponent's starter recorded by the (latest) GAME_START, if any. */
function gameStartOpponentPitcherId(events: readonly GameEvent[], weAreHome: boolean): string | null {
  const start = [...events]
    .filter((event) => event.eventType === EventType.GAME_START)
    .sort((a, b) => b.sequenceNumber - a.sequenceNumber)[0];
  if (!start) return null;
  const payload = start.payload as { homeLineupPitcherId?: unknown; awayLineupPitcherId?: unknown };
  const id = weAreHome ? payload.awayLineupPitcherId : payload.homeLineupPitcherId;
  return typeof id === 'string' && id.length > 0 ? id : null;
}
