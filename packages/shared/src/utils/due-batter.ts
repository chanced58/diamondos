import {
  EventType,
  SubstitutionType,
  type GameEvent,
  type SubstitutionPayload,
} from '../types/game-event';

/** A batting-order slot: who occupies which spot in the order. */
export interface BattingSlot {
  playerId: string;
  battingOrder: number;
}

/** Minimal event shape so both WDB-mapped and web-row-mapped events work. */
type LineupEvent = Pick<GameEvent, 'eventType' | 'payload'>;

/**
 * Fold SUBSTITUTION events (pinch hitters/runners, defensive subs, lineup
 * extensions) into a base batting order so the due-batter rotation reflects
 * mid-game changes. Id-only port of the web ScoringBoard's
 * applySubstitutions. Events must already be void/revert-filtered
 * (see filterVoidedAndRevertedEvents) and sorted by sequence number.
 */
export function applyLineupSubstitutions(
  slots: BattingSlot[],
  events: LineupEvent[],
  opts?: { forOpponent?: boolean },
): BattingSlot[] {
  const forOpponent = opts?.forOpponent ?? false;
  const result = slots.map((s) => ({ ...s }));

  for (const event of events) {
    if (event.eventType !== EventType.SUBSTITUTION) continue;
    const p = (event.payload ?? {}) as Partial<SubstitutionPayload>;
    if (Boolean(p.isOpponentSubstitution) !== forOpponent) continue;
    // Position changes move a fielder, not a batting slot.
    if (p.substitutionType === SubstitutionType.POSITION_CHANGE) continue;
    const inId = p.inPlayerId;
    if (!inId) continue;

    // Lineup extension: no outgoing player + an explicit batting order slot
    // means a new batter joins the end of the order (10th, 11th, …).
    if (!p.outPlayerId && typeof p.battingOrderPosition === 'number') {
      const battingOrder = p.battingOrderPosition;
      if (!result.some((s) => s.battingOrder === battingOrder)) {
        result.push({ playerId: inId, battingOrder });
        result.sort((a, b) => a.battingOrder - b.battingOrder);
      }
      continue;
    }

    const idx = result.findIndex((s) => s.playerId === p.outPlayerId);
    if (idx === -1) continue;
    result[idx] = { ...result[idx], playerId: inId };
  }

  return result;
}

/**
 * Every player who has held a batting slot this game, mapped to that slot's
 * batting order — including players since substituted out, so the batter
 * who completed an earlier PA can still be placed in the order. Applies the
 * same SUBSTITUTION rules as applyLineupSubstitutions; events must be
 * void/revert-filtered and sorted by sequence number.
 */
export function battingOrderHistory(
  slots: BattingSlot[],
  events: LineupEvent[],
  opts?: { forOpponent?: boolean },
): Map<string, number> {
  const forOpponent = opts?.forOpponent ?? false;
  const history = new Map(slots.map((s) => [s.playerId, s.battingOrder]));

  for (const event of events) {
    if (event.eventType !== EventType.SUBSTITUTION) continue;
    const p = (event.payload ?? {}) as Partial<SubstitutionPayload>;
    if (Boolean(p.isOpponentSubstitution) !== forOpponent) continue;
    if (p.substitutionType === SubstitutionType.POSITION_CHANGE) continue;
    const inId = p.inPlayerId;
    if (!inId) continue;

    if (!p.outPlayerId && typeof p.battingOrderPosition === 'number') {
      history.set(inId, p.battingOrderPosition);
      continue;
    }

    const outOrder = p.outPlayerId ? history.get(p.outPlayerId) : undefined;
    if (outOrder !== undefined) history.set(inId, outOrder);
  }

  return history;
}

/**
 * Which batter is due up.
 *
 * Anchored on `lastBatterOrder` — the batting order of whoever completed the
 * offensive team's most recent PA (battingOrderHistory, keyed by
 * lastCompletedTopHalfBatterId / lastCompletedBottomHalfBatterId from
 * deriveGameState): the next slot after it, wrapping to the top. Anchoring
 * on the last batter rather than a PA count keeps the rotation in place when
 * the order grows or shrinks mid-game — a batter added after the first time
 * through bats after the current last slot instead of shifting everyone.
 *
 * With no anchor (no PA yet, or the last batter never held a slot), cycles
 * by index: `completedTeamPAs % slots.length`, so non-contiguous batting
 * orders — e.g. slots 1,2,3,5,… after a removal — still rotate through
 * every batter. `completedTeamPAs` is the offensive team's cumulative
 * completed plate appearances (completedTopHalfPAs / completedBottomHalfPAs).
 */
export function deriveDueBatter(
  slots: BattingSlot[],
  completedTeamPAs: number,
  lastBatterOrder?: number | null,
): { playerId: string; battingOrder: number; index: number } | null {
  if (slots.length === 0) return null;
  const sorted = [...slots].sort((a, b) => a.battingOrder - b.battingOrder);
  const index =
    lastBatterOrder == null
      ? completedTeamPAs % sorted.length
      : // No later slot (-1) → the order turns over to the top.
        Math.max(0, sorted.findIndex((s) => s.battingOrder > lastBatterOrder));
  const slot = sorted[index];
  return { playerId: slot.playerId, battingOrder: slot.battingOrder, index };
}

/**
 * Event-payload player attribution for whichever half-inning is active.
 * Payload convention (types/game-event.ts): `batterId`/`pitcherId` reference
 * platform players; `opponentBatterId`/`opponentPitcherId` reference
 * opponent players. Exactly one of each pair should be set per event.
 */
export interface HalfAttribution {
  batterId?: string;
  opponentBatterId?: string;
  pitcherId?: string;
  opponentPitcherId?: string;
}

/**
 * Build the correct batter/pitcher payload fields for the active half.
 *
 * Our side always uses OUR derived ids (the due batter from the lineup, our
 * current pitcher from the lineup / pitching changes) — never the reducer's
 * `currentBatterId`/`currentPitcherId`, which INNING_CHANGE resets to null and
 * which can hold the opponent's or a stale id. The opponent side is filled
 * from the reducer state, but only when that id is NOT one of ours (guards
 * against a stale leak from our own half being mis-filed as the opponent).
 *
 * - Our offensive half: `batterId` = our due batter; `opponentPitcherId` =
 *   the scorer-known opponent pitcher, else the state pitcher, when it is not
 *   one of ours.
 * - Our defensive half: `pitcherId` = our current pitcher; `opponentBatterId`
 *   = the state batter when it is not one of ours.
 *
 * Ids of unknown provenance are omitted rather than mis-attributed; stats
 * modules skip events with no batter/pitcher rather than credit a wrong
 * player.
 */
export function attributePlayersForHalf(args: {
  weAreHome: boolean;
  isTopOfInning: boolean;
  /** The batter we derived from our own lineup (due batter or override). */
  ourBatterId: string | null;
  /** Our current pitcher, derived from GAME_START + our PITCHING_CHANGEs
   *  (persists across innings — unlike gameState.currentPitcherId, which
   *  INNING_CHANGE resets to null). */
  ourPitcherId: string | null;
  /** gameState.currentPitcherId — used only to identify the opponent pitcher,
   *  and only when `opponentPitcherId` is not given. */
  statePitcherId: string | null;
  /** The opponent's pitcher as the scorer knows it (their lineup's P, then
   *  their pitching changes). Wins over `statePitcherId` when set, since the
   *  reducer's pitcher is reset every inning and mobile never sets it for the
   *  opponent. Null/omitted keeps the `statePitcherId` behavior. */
  opponentPitcherId?: string | null;
  /** gameState.currentBatterId — used only to identify the opponent batter. */
  stateBatterId: string | null;
  /** Every platform player id we can attribute to: roster + lineup (incl. guests). */
  ourPlayerIds: ReadonlySet<string>;
}): HalfAttribution {
  const { weAreHome, isTopOfInning, ourBatterId, ourPitcherId, statePitcherId, stateBatterId, ourPlayerIds } = args;
  const opponentPitcherId = args.opponentPitcherId ?? statePitcherId;
  // Home bats in the bottom half; away bats in the top half.
  const weBat = weAreHome ? !isTopOfInning : isTopOfInning;
  const result: HalfAttribution = {};

  if (weBat) {
    if (ourBatterId) result.batterId = ourBatterId;
    if (opponentPitcherId && !ourPlayerIds.has(opponentPitcherId)) {
      result.opponentPitcherId = opponentPitcherId;
    }
  } else {
    if (ourPitcherId) result.pitcherId = ourPitcherId;
    if (stateBatterId && !ourPlayerIds.has(stateBatterId)) {
      result.opponentBatterId = stateBatterId;
    }
  }

  return result;
}

/** An order shorter than this is treated as still being built as batters come up. */
export const COMPLETE_BATTING_ORDER_LENGTH = 9;

export type DueBatterResolution =
  | { kind: 'due'; playerId: string; battingOrder: number; index: number }
  /** The scorer must say who is up: add the next new batter, or go back to
   *  `topOfOrder` (null when the order is empty). */
  | { kind: 'ask'; topOfOrder: BattingSlot | null }
  /** An empty spot left by a dropped batter is up (0-based, after the last
   *  active batter): the scorer accepts an automatic out or passes it. */
  | { kind: 'vacancy'; index: number };

export interface DueBatterVacancyOptions {
  /** Empty spots after the last active batter (ActiveBattingOrderState.vacancyCount). */
  vacancies?: number;
  /** Set when the side's last turn was an empty spot (lastBattingTurn). */
  lastVacancyIndex?: number | null;
}

/**
 * deriveDueBatter, plus the cases where the app must not guess who is up:
 *
 * - The order is empty — no one has been entered yet.
 * - The order is still being built (fewer than
 *   COMPLETE_BATTING_ORDER_LENGTH batters) and its last batter has just
 *   batted. The next man up is either a new batter the scorer adds or the
 *   top of the order; only the scorer knows which. A complete order wraps to
 *   the top on its own.
 *
 * And the case where no one is up: dropped batters left empty spots after
 * the last active batter, and one of them is due (`vacancy`). An order with
 * empty spots is not being built, so it never asks; after its last empty
 * spot it goes back to the top.
 */
export function resolveDueBatter(
  slots: BattingSlot[],
  completedTeamPAs: number,
  lastBatterOrder?: number | null,
  options: DueBatterVacancyOptions = {},
): DueBatterResolution {
  const vacancies = Math.max(0, options.vacancies ?? 0);
  const lastVacancyIndex = options.lastVacancyIndex;
  if (lastVacancyIndex != null) {
    if (lastVacancyIndex + 1 < vacancies) return { kind: 'vacancy', index: lastVacancyIndex + 1 };
    const top = [...slots].sort((a, b) => a.battingOrder - b.battingOrder)[0];
    return top
      ? { kind: 'due', playerId: top.playerId, battingOrder: top.battingOrder, index: 0 }
      : { kind: 'ask', topOfOrder: null };
  }

  const due = deriveDueBatter(slots, completedTeamPAs, lastBatterOrder);
  if (!due) return { kind: 'ask', topOfOrder: null };

  // With an anchor, the order has turned over only when no slot comes after
  // the last batter — an anchor below every slot (slot 1 removed after he
  // batted) just means the first remaining slot is due.
  const turnedOver =
    lastBatterOrder == null
      ? due.index === 0 && completedTeamPAs > 0
      : !slots.some((s) => s.battingOrder > lastBatterOrder);
  if (turnedOver && vacancies > 0) return { kind: 'vacancy', index: 0 };
  if (turnedOver && slots.length < COMPLETE_BATTING_ORDER_LENGTH) {
    return { kind: 'ask', topOfOrder: { playerId: due.playerId, battingOrder: due.battingOrder } };
  }
  return { kind: 'due', ...due };
}
