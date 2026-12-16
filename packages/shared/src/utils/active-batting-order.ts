import type { LeagueScoringSettings } from '../types/league-scoring-settings';
import { EventType, SubstitutionType, type GameEvent } from '../types/game-event';
import { resolveDueBatter, type DueBatterResolution } from './due-batter';

/**
 * A batting order shorter than this because batters were dropped has empty
 * spots after its last active batter; each one, when it comes up, is offered
 * to the scorer as an automatic out.
 */
export const FULL_BATTING_ORDER_LENGTH = 9;

export interface ActiveBattingSlot {
  playerId: string;
  /** Stable identity for this lineup slot, even when earlier slots are removed. */
  battingOrder: number;
}

export function lineupExtensionError(input: { activeCount: number; maxBatters: number; maxRecordedPosition: number }): string | null {
  if (input.activeCount >= input.maxBatters) return `The order is full at ${input.maxBatters} batters.`;
  if (input.maxRecordedPosition >= 30) return 'The order cannot exceed 30 batting slots.';
  return null;
}

/** Historical slots stay reserved across resets/undo; canceled unsynced attempts never owned a slot. */
export function getLineupExtensionHistory(
  slots: readonly ActiveBattingSlot[],
  events: readonly (Pick<GameEvent, 'eventType' | 'payload'> & Partial<Pick<GameEvent, 'id'>>)[],
  options: { forOpponent?: boolean } = {},
): { playerIds: Set<string>; maxRecordedPosition: number } {
  const playerIds = new Set(slots.map((slot) => slot.playerId));
  let maxRecordedPosition = Math.max(0, ...slots.map((slot) => slot.battingOrder));
  const canceledIds = new Set(events.flatMap((event) => {
    const payload = (event.payload ?? {}) as Record<string, unknown>;
    return event.eventType === EventType.EVENT_VOIDED && payload.cancelledBeforeSync === true
      && typeof payload.voidedEventId === 'string'
      ? [payload.voidedEventId] : [];
  }));
  for (const event of events) {
    const payload = (event.payload ?? {}) as Record<string, unknown>;
    if ((event.id !== undefined && canceledIds.has(event.id)) || event.eventType !== EventType.SUBSTITUTION
      || payload.substitutionType !== SubstitutionType.LINEUP_EXTENSION
      || Boolean(payload.isOpponentSubstitution) !== Boolean(options.forOpponent)) continue;
    if (typeof payload.inPlayerId === 'string') playerIds.add(payload.inPlayerId);
    const position = payload.battingOrderPosition;
    if (typeof position === 'number' && Number.isInteger(position)) maxRecordedPosition = Math.max(maxRecordedPosition, position);
  }
  return { playerIds, maxRecordedPosition };
}

/** Projected extension rows belong to their events, even after a void or undo. */
export function initialBattingOrderSlots<T extends ActiveBattingSlot>(
  slots: readonly T[],
  events: readonly (Pick<GameEvent, 'eventType' | 'payload'> & Partial<Pick<GameEvent, 'id'>>)[],
  options: { forOpponent?: boolean } = {},
): T[] {
  const cancelledBeforeSync = new Set(events.flatMap((event) => {
    const payload = (event.payload ?? {}) as Record<string, unknown>;
    return event.eventType === EventType.EVENT_VOIDED && payload.cancelledBeforeSync === true
      && typeof payload.voidedEventId === 'string'
      ? [payload.voidedEventId] : [];
  }));
  const projected = new Set(events.flatMap((event) => {
    const payload = (event.payload ?? {}) as Record<string, unknown>;
    if (event.eventType !== EventType.SUBSTITUTION || payload.substitutionType !== SubstitutionType.LINEUP_EXTENSION
      || (event.id !== undefined && cancelledBeforeSync.has(event.id))
      || Boolean(payload.isOpponentSubstitution) !== Boolean(options.forOpponent)) return [];
    return [`${payload.inPlayerId}:${payload.battingOrderPosition}`];
  }));
  return slots.filter((slot) => !projected.has(`${slot.playerId}:${slot.battingOrder}`));
}

export interface ActiveBattingOrderState {
  slots: ActiveBattingSlot[];
  /** Null while an empty spot is due (`dueVacancyIndex` is set). */
  nextBatterId: string | null;
  nextBattingOrderPosition: number | null;
  /**
   * Empty spots after the last active batter: one for each drop that took a
   * full order (empty spots included) below FULL_BATTING_ORDER_LENGTH
   * batters, minus batters added since.
   */
  vacancyCount: number;
  /** The 0-based empty spot that is due up, or null when a batter is. */
  dueVacancyIndex: number | null;
  /**
   * Batters dropped from the order (lineup contraction). A dropped batter is
   * out for the rest of the game, so pickers that bring a player into the
   * order leave them out.
   */
  droppedPlayerIds: string[];
}

export interface ActiveBattingOrderOptions {
  /** True when this lineup is the batting side during the top half. */
  batsOnTop: boolean;
  /** True for the opposing lineup; untagged legacy subs target our team. */
  forOpponent?: boolean;
}

export interface ActiveBattingOrderReducer {
  apply(event: GameEvent): void;
  snapshot(): ActiveBattingOrderState;
}

const PA_COMPLETION_EVENTS = new Set<string>([
  EventType.HIT,
  EventType.OUT,
  EventType.WALK,
  EventType.HIT_BY_PITCH,
  EventType.STRIKEOUT,
  EventType.DROPPED_THIRD_STRIKE,
  EventType.SACRIFICE_BUNT,
  EventType.SACRIFICE_FLY,
  EventType.FIELD_ERROR,
  EventType.CATCHER_INTERFERENCE,
  EventType.DOUBLE_PLAY,
  EventType.TRIPLE_PLAY,
]);

function payloadOf(event: GameEvent): Record<string, unknown> {
  return (event.payload ?? {}) as Record<string, unknown>;
}

function eventTypeOf(event: GameEvent): string {
  return String(event.eventType);
}

/** Remove reset, pitch-reverted, and explicitly voided changes before replay. */
export function effectiveBattingOrderEvents(events: readonly GameEvent[]): GameEvent[] {
  const result: GameEvent[] = [];
  const ordered = [...events].sort((a, b) => a.sequenceNumber - b.sequenceNumber);

  for (const event of ordered) {
    const eventType = eventTypeOf(event);
    const payload = payloadOf(event);
    if (eventType === 'game_reset') {
      result.length = 0;
    } else if (eventType === EventType.PITCH_REVERTED) {
      const revertTo = Number(payload.revertToSequenceNumber);
      result.splice(0, result.length, ...result.filter((row) => row.sequenceNumber <= revertTo));
    } else if (eventType === EventType.EVENT_VOIDED) {
      const index = result.findIndex((row) => row.id === payload.voidedEventId);
      if (index >= 0) result.splice(index, 1);
    } else {
      result.push(event);
    }
  }

  return result;
}

/** True once the previous PA is complete and before the next pitch begins. */
export function isBetweenPlateAppearances(events: readonly GameEvent[]): boolean {
  const effectiveEvents = effectiveBattingOrderEvents(events);
  const lastPitch = [...effectiveEvents].reverse().find((event) => event.eventType === EventType.PITCH_THROWN);
  if (!lastPitch) return true;
  const lastInningChange = [...effectiveEvents].reverse().find((event) => event.eventType === EventType.INNING_CHANGE);
  if (lastInningChange && lastInningChange.sequenceNumber > lastPitch.sequenceNumber) return true;
  const lastCompletedPa = [...effectiveEvents].reverse().find((event) =>
    PA_COMPLETION_EVENTS.has(eventTypeOf(event)),
  );
  return !!lastCompletedPa && lastCompletedPa.sequenceNumber > lastPitch.sequenceNumber;
}

export function createActiveBattingOrderReducer(
  initialSlots: readonly ActiveBattingSlot[],
  options: ActiveBattingOrderOptions,
): ActiveBattingOrderReducer {
  const slots = initialSlots
    .filter((slot) => slot.playerId && Number.isInteger(slot.battingOrder) && slot.battingOrder > 0)
    .map((slot) => ({ ...slot }))
    .sort((a, b) => a.battingOrder - b.battingOrder)
    .filter((slot, index, sorted) => index === 0 || sorted[index - 1].battingOrder !== slot.battingOrder);
  let nextBattingOrderPosition: number | null = slots[0]?.battingOrder ?? null;
  let lastCompletedSlotPosition: number | null = null;
  let vacancyCount = 0;
  // Set while an empty spot is due; nextBattingOrderPosition is null then.
  let dueVacancyIndex: number | null = null;
  const droppedPlayerIds = new Set<string>();

  function snapshot(): ActiveBattingOrderState {
    const currentSlot = dueVacancyIndex === null
      ? slots.find((slot) => slot.battingOrder === nextBattingOrderPosition) ?? null
      : null;
    return {
      slots: slots.map((slot) => ({ ...slot })),
      nextBatterId: currentSlot?.playerId ?? null,
      nextBattingOrderPosition: currentSlot?.battingOrder ?? null,
      vacancyCount,
      dueVacancyIndex,
      droppedPlayerIds: [...droppedPlayerIds],
    };
  }

  function dueAt(position: number | null): void {
    nextBattingOrderPosition = position;
    dueVacancyIndex = null;
  }

  /**
   * The turn at slot `index` is over: the next slot, else the first empty
   * spot, else the top. An unknown slot (-1) goes back to the top.
   */
  function advanceFromSlot(index: number): void {
    if (index < 0) {
      lastCompletedSlotPosition = null;
      return dueAt(slots[0]?.battingOrder ?? null);
    }
    lastCompletedSlotPosition = slots[index]?.battingOrder ?? null;
    const next = slots[index + 1];
    if (next) return dueAt(next.battingOrder);
    if (vacancyCount > 0) {
      nextBattingOrderPosition = null;
      dueVacancyIndex = 0;
      return;
    }
    dueAt(slots[0]?.battingOrder ?? null);
  }

  /** An empty spot's turn is over (automatic out or passed): the next spot, else the top. */
  function advanceFromVacancy(index: number): void {
    lastCompletedSlotPosition = null;
    if (index + 1 < vacancyCount) {
      nextBattingOrderPosition = null;
      dueVacancyIndex = index + 1;
      return;
    }
    dueAt(slots[0]?.battingOrder ?? null);
  }

  function apply(event: GameEvent): void {
    const eventType = eventTypeOf(event);
    const payload = payloadOf(event);

    if (eventType === EventType.GAME_START) {
      const leadoffId = options.batsOnTop
        ? payload.awayLeadoffBatterId
        : payload.homeLeadoffBatterId;
      const leadoffSlot = slots.find((slot) => slot.playerId === leadoffId);
      if (leadoffSlot) dueAt(leadoffSlot.battingOrder);
      return;
    }

    if (eventType === EventType.SUBSTITUTION) {
      const isOpponentSubstitution = payload.isOpponentSubstitution === true;
      if (isOpponentSubstitution !== (options.forOpponent ?? false)) return;

      const substitutionType = payload.substitutionType as string | undefined;
      // A courtesy runner only runs; the player he ran for keeps the slot.
      if (substitutionType === SubstitutionType.COURTESY_RUNNER) return;
      const inPlayerId = typeof payload.inPlayerId === 'string' ? payload.inPlayerId : null;
      const outPlayerId = typeof payload.outPlayerId === 'string' ? payload.outPlayerId : null;
      const position = Number.isInteger(payload.battingOrderPosition)
        ? payload.battingOrderPosition as number
        : null;
      const removedPosition = Number.isInteger(payload.removedBattingOrderPosition)
        ? payload.removedBattingOrderPosition as number
        : position;

      const isLineupExtension =
        substitutionType === SubstitutionType.LINEUP_EXTENSION ||
        (!outPlayerId && position !== null && !slots.some((slot) => slot.battingOrder === position));
      if (isLineupExtension) {
        if (inPlayerId && position && !slots.some((slot) => slot.battingOrder === position)) {
          const previousMaxPosition = slots[slots.length - 1]?.battingOrder ?? null;
          const cursorWrappedAfterLastSlot =
            dueVacancyIndex === null &&
            previousMaxPosition !== null &&
            nextBattingOrderPosition === slots[0]?.battingOrder &&
            lastCompletedSlotPosition === previousMaxPosition;
          slots.push({ playerId: inPlayerId, battingOrder: position });
          droppedPlayerIds.delete(inPlayerId);
          slots.sort((a, b) => a.battingOrder - b.battingOrder);
          // The new batter fills an empty spot; if that spot was due, he is.
          vacancyCount = Math.min(vacancyCount, Math.max(0, FULL_BATTING_ORDER_LENGTH - slots.length));
          if (nextBattingOrderPosition === null || dueVacancyIndex !== null || cursorWrappedAfterLastSlot) {
            dueAt(position);
          }
        }
        return;
      }

      if (substitutionType === SubstitutionType.LINEUP_CONTRACTION) {
        if (removedPosition === null) return;
        const index = slots.findIndex((slot) =>
          slot.battingOrder === removedPosition && (!outPlayerId || slot.playerId === outPlayerId),
        );
        if (index < 0) return;
        // A drop that takes a full order (empty spots included) below
        // FULL_BATTING_ORDER_LENGTH leaves an empty spot behind; an order that
        // was already short just closes up.
        const orderWasFull = slots.length + vacancyCount >= FULL_BATTING_ORDER_LENGTH;
        const [removed] = slots.splice(index, 1);
        droppedPlayerIds.add(removed.playerId);
        if (orderWasFull && slots.length < FULL_BATTING_ORDER_LENGTH) {
          vacancyCount = Math.min(vacancyCount + 1, FULL_BATTING_ORDER_LENGTH - slots.length);
        }
        if (dueVacancyIndex === null && nextBattingOrderPosition === removed.battingOrder) {
          // The dropped batter was due: whoever follows his spot is.
          const following = slots[index];
          if (following) dueAt(following.battingOrder);
          else if (vacancyCount > 0) {
            nextBattingOrderPosition = null;
            dueVacancyIndex = 0;
          } else dueAt(slots[0]?.battingOrder ?? null);
        }
        return;
      }

      if (!inPlayerId) return;
      const slotIndex = outPlayerId
        ? slots.findIndex((slot) => slot.playerId === outPlayerId)
        : position === null
          ? -1
          : slots.findIndex((slot) => slot.battingOrder === position);
      if (slotIndex >= 0) {
        slots[slotIndex] = { ...slots[slotIndex], playerId: inPlayerId };
        // Back in the order (e.g. events merged from two phones): no longer dropped.
        droppedPlayerIds.delete(inPlayerId);
      }
      return;
    }

    if (event.isTopOfInning !== options.batsOnTop || slots.length === 0) return;

    if (eventType === EventType.AUTOMATIC_OUT) {
      advanceFromVacancy(dueVacancyIndex ?? vacancyIndexOf(payload) ?? 0);
      return;
    }

    if (eventType === EventType.BATTER_SKIPPED) {
      const vacancyIndex = vacancyIndexOf(payload);
      if (vacancyIndex !== null) {
        advanceFromVacancy(dueVacancyIndex ?? vacancyIndex);
        return;
      }
      // A skipped batter's turn passes as if he had batted; he keeps his slot.
      const skippedIndex = slots.findIndex((slot) => slot.battingOrder === payload.battingOrderPosition);
      const currentIndex = skippedIndex >= 0
        ? skippedIndex
        : slots.findIndex((slot) => slot.battingOrder === nextBattingOrderPosition);
      advanceFromSlot(currentIndex);
      return;
    }

    if (PA_COMPLETION_EVENTS.has(eventType)) {
      // Rotate from whoever actually batted when he holds a slot (a scorer
      // can point the rotation at another batter), else from the cursor. A
      // plate appearance recorded while an empty spot was due (another
      // device, before it saw the drop) belongs to the top of the order.
      const batterId = typeof payload.batterId === 'string'
        ? payload.batterId
        : typeof payload.opponentBatterId === 'string' ? payload.opponentBatterId : null;
      const batterIndex = batterId ? slots.findIndex((slot) => slot.playerId === batterId) : -1;
      const currentIndex = batterIndex >= 0
        ? batterIndex
        : dueVacancyIndex !== null
          ? 0
          : slots.findIndex((slot) => slot.battingOrder === nextBattingOrderPosition);
      advanceFromSlot(currentIndex);
    }
  }

  return { apply, snapshot };
}

function vacancyIndexOf(payload: Record<string, unknown>): number | null {
  const index = payload.vacancyIndex;
  return typeof index === 'number' && Number.isInteger(index) && index >= 0 ? index : null;
}

export function deriveActiveBattingOrder(
  initialSlots: readonly ActiveBattingSlot[],
  events: readonly GameEvent[],
  options: ActiveBattingOrderOptions,
): ActiveBattingOrderState {
  const reducer = createActiveBattingOrderReducer(initialBattingOrderSlots(initialSlots, events, options), options);
  for (const event of effectiveBattingOrderEvents(events)) reducer.apply(event);
  return reducer.snapshot();
}

/**
 * Why a batter cannot be dropped right now, or null. A drop takes the batter
 * out of the order for the rest of the game with no replacement; the due
 * batter may be dropped (whoever follows him is then due), a runner may not
 * (put a pinch runner in first).
 */
export function validateLineupContraction(input: {
  slot: ActiveBattingSlot;
  settings: LeagueScoringSettings;
  runnersOnBase: readonly string[];
  betweenPlateAppearances: boolean;
}): string | null {
  if (!input.settings.lineup.allowMidGameContraction) {
    return 'This game\'s rules do not allow dropping batters.';
  }
  if (!input.betweenPlateAppearances) {
    return 'Batters can only be dropped between plate appearances.';
  }
  if (input.runnersOnBase.includes(input.slot.playerId)) {
    return 'A player on base cannot be dropped. Put in a pinch runner first.';
  }
  return null;
}

/**
 * Why the batting side's due turn cannot be skipped right now, or null.
 * Skipping passes the due batter (or empty spot) with no plate appearance.
 */
export function validateBatterSkip(input: {
  betweenPlateAppearances: boolean;
  outs: number;
  hasDueTurn: boolean;
}): string | null {
  if (!input.betweenPlateAppearances) return 'Finish the current plate appearance before skipping.';
  if (input.outs >= 3) return 'The half-inning is over.';
  if (!input.hasDueTurn) return 'No batter is due.';
  return null;
}

export type BattingTurn =
  | { kind: 'plate_appearance'; sequenceNumber: number }
  | { kind: 'skip'; battingOrder: number; sequenceNumber: number }
  | { kind: 'vacancy'; index: number; sequenceNumber: number };

/**
 * The batting side's most recent turn in its order: a completed plate
 * appearance, a skipped batter, or an empty spot (automatic out or passed).
 * Callers that rotate from the last batter's slot (resolveDueBatter) anchor
 * on a skip's slot, and continue past an empty spot, instead of the last
 * batter who actually batted. Events must be void/revert-filtered.
 */
export function lastBattingTurn(
  events: readonly GameEvent[],
  options: { batsOnTop: boolean },
): BattingTurn | null {
  let turn: BattingTurn | null = null;
  for (const event of events) {
    if (event.isTopOfInning !== options.batsOnTop) continue;
    const eventType = eventTypeOf(event);
    const payload = payloadOf(event);
    const sequenceNumber = event.sequenceNumber;
    if (PA_COMPLETION_EVENTS.has(eventType)) {
      turn = { kind: 'plate_appearance', sequenceNumber };
    } else if (eventType === EventType.AUTOMATIC_OUT) {
      turn = { kind: 'vacancy', index: vacancyIndexOf(payload) ?? 0, sequenceNumber };
    } else if (eventType === EventType.BATTER_SKIPPED) {
      const vacancyIndex = vacancyIndexOf(payload);
      if (vacancyIndex !== null) turn = { kind: 'vacancy', index: vacancyIndex, sequenceNumber };
      else if (typeof payload.battingOrderPosition === 'number') {
        turn = { kind: 'skip', battingOrder: payload.battingOrderPosition, sequenceNumber };
      }
    }
  }
  return turn;
}

/**
 * Who is up for one side, for a scorer that rotates from the last batter
 * (resolveDueBatter) rather than replaying the order's cursor. Once a drop
 * has left empty spots, or the side's last turn was one, the replayed order
 * decides: it knows where the empty spots fall, whom a dropped due batter
 * hands the turn to, and when a later batter filled a spot. Otherwise the
 * rotation runs from the last batter's slot, or a skipped batter's, as before.
 */
export function resolveBattingTurn(input: {
  order: ActiveBattingOrderState;
  completedTeamPAs: number;
  lastBatterOrder: number | null | undefined;
  lastTurn: BattingTurn | null;
}): DueBatterResolution {
  const { order, lastTurn } = input;
  if (order.vacancyCount > 0 || lastTurn?.kind === 'vacancy') {
    if (order.dueVacancyIndex !== null) return { kind: 'vacancy', index: order.dueVacancyIndex };
    const sorted = [...order.slots].sort((a, b) => a.battingOrder - b.battingOrder);
    const index = sorted.findIndex((slot) => slot.playerId === order.nextBatterId);
    if (index >= 0) {
      return { kind: 'due', playerId: sorted[index].playerId, battingOrder: sorted[index].battingOrder, index };
    }
  }
  const anchor = lastTurn?.kind === 'skip' ? lastTurn.battingOrder : input.lastBatterOrder;
  return resolveDueBatter(order.slots, input.completedTeamPAs, anchor);
}
