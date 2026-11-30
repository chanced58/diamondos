import type { Matchup } from './matchups';
import { dayNumberOf, localMomentOf, weekKeyOf, zoneForField } from './local-time';
import { playDaysOf, roundTargetDay, type PlacementSlot } from './placement-slots';
import type { BookedGame, ScheduleField } from './types';

/**
 * One greedy placement pass: rounds in order, slots in time order, each matchup
 * into its lowest-cost legal slot. `generate.ts` runs it with and without
 * spreading and doubleheaders and keeps the best result.
 */

/** Cost per day a game lands away from its round's target day. */
const DAY_COST = 100;
const FIELD_USE_COST = 1;
const START_TIME_USE_COST = 1;
/**
 * Per free slot skipped earlier the same day that the rest of the round cannot
 * fill: the next round starts after this round's last game, so it is lost.
 */
const WASTED_SLOT_COST = 10;
/**
 * Per team doubling up: three days' worth, so a slot that doubles up one team
 * beats one that doubles up two, but a doubleheader still beats waiting a week.
 */
const DOUBLEHEADER_COST = 300;
/** Per team doubling up, scaled by the pass's fairness factor. */
const DOUBLEHEADER_ABOVE_MINIMUM_COST = 20000;
const DOUBLEHEADER_CONSECUTIVE_WEEK_COST = 3000;
/** Per team whose two games that day are not back to back at the same park. */
const DOUBLEHEADER_APART_COST = 50;

export type PlacementPass = {
  /** Aim round n at an even share of the play days; otherwise each round goes as early as it can. */
  spread: boolean;
  /** Doubleheaders are allowed only on this day number or later; null forbids them. */
  doubleheadersFromDay: number | null;
  /** Scales the cost of an uneven or consecutive-week doubleheader. */
  fairness: number;
};

export type PlacementResult = {
  placed: { matchup: Matchup; slotIndex: number }[];
  unplaced: Matchup[];
  doubleheadersByTeam: Map<string, number>;
};

type Appearance = { opponent: string; startMs: number; endMs: number; fieldId: string | null };

type TeamState = {
  perDay: Map<number, Appearance[]>;
  perWeek: Map<string, number>;
  doubleheaders: number;
  doubleheaderWeeks: Set<string>;
  fieldUse: Map<string, number>;
  startTimeUse: Map<string, number>;
};

function newTeamState(): TeamState {
  return {
    perDay: new Map(),
    perWeek: new Map(),
    doubleheaders: 0,
    doubleheaderWeeks: new Set(),
    fieldUse: new Map(),
    startTimeUse: new Map(),
  };
}

function addAppearance(
  state: TeamState,
  appearance: Appearance,
  dayNumber: number,
  weekKey: string,
) {
  const sameDay = state.perDay.get(dayNumber) ?? [];
  if (sameDay.length === 1) {
    state.doubleheaders += 1;
    state.doubleheaderWeeks.add(weekKey);
  }
  state.perDay.set(dayNumber, [...sameDay, appearance]);
  state.perWeek.set(weekKey, (state.perWeek.get(weekKey) ?? 0) + 1);
}

function initialTeamStates(teamIds: string[], booked: BookedGame[], fields: ScheduleField[]) {
  const states = new Map(teamIds.map((id) => [id, newTeamState()]));
  for (const game of booked) {
    const local = localMomentOf(game.startsAt, zoneForField(game.fieldId, fields));
    const startMs = Date.parse(game.startsAt);
    const endMs = Date.parse(game.endsAt);
    for (const [team, opponent] of [
      [game.homeTeamId, game.awayTeamId],
      [game.awayTeamId, game.homeTeamId],
    ]) {
      const state = states.get(team);
      if (!state) continue;
      addAppearance(
        state,
        { opponent, startMs, endMs, fieldId: game.fieldId },
        dayNumberOf(local.localDate),
        weekKeyOf(local.localDate),
      );
    }
  }
  return states;
}

type Context = {
  slots: PlacementSlot[];
  taken: boolean[];
  teams: Map<string, TeamState>;
  maxGamesPerWeek: number | null;
  pass: PlacementPass;
  minimumDoubleheaders: number;
};

/** The cost one team adds to a slot, or null when the slot is illegal for it. */
function teamCost(
  context: Context,
  team: string,
  opponent: string,
  slot: PlacementSlot,
): number | null {
  const state = context.teams.get(team) as TeamState;
  const sameDay = state.perDay.get(slot.dayNumber) ?? [];
  if (sameDay.length >= 2) return null;
  if (
    context.maxGamesPerWeek !== null &&
    (state.perWeek.get(slot.weekKey) ?? 0) >= context.maxGamesPerWeek
  )
    return null;
  for (const day of [slot.dayNumber - 1, slot.dayNumber, slot.dayNumber + 1]) {
    for (const game of state.perDay.get(day) ?? []) {
      if (game.startMs < slot.endMs && slot.startMs < game.endMs) return null;
    }
  }

  let cost = FIELD_USE_COST * (state.fieldUse.get(slot.fieldId) ?? 0);
  cost += START_TIME_USE_COST * (state.startTimeUse.get(slot.time) ?? 0);
  if (sameDay.length === 0) return cost;

  const { pass } = context;
  const earlier = sameDay[0];
  const fromDay = pass.doubleheadersFromDay;
  if (fromDay === null || slot.dayNumber < fromDay || earlier.opponent === opponent) return null;
  cost += DOUBLEHEADER_COST;
  if (state.doubleheaders > context.minimumDoubleheaders)
    cost += DOUBLEHEADER_ABOVE_MINIMUM_COST * pass.fairness;
  if (
    state.doubleheaderWeeks.has(slot.previousWeekKey) ||
    state.doubleheaderWeeks.has(slot.nextWeekKey)
  ) {
    cost += DOUBLEHEADER_CONSECUTIVE_WEEK_COST * pass.fairness;
  }
  const backToBack =
    earlier.fieldId === slot.fieldId &&
    (earlier.endMs === slot.startMs || slot.endMs === earlier.startMs);
  if (!backToBack) cost += DOUBLEHEADER_APART_COST;
  return cost;
}

function isSlotFree(context: Context, index: number): boolean {
  return (
    !context.taken[index] &&
    context.slots[index].overlapping.every((other) => !context.taken[other])
  );
}

/**
 * The matchup's cheapest legal slot at or after the cursor, costed by distance
 * from `targetDay` (never before the cursor's day); `othersInRound` can still
 * fill slots it skips.
 */
function bestSlotFor(
  context: Context,
  matchup: Matchup,
  cursor: number,
  targetDay: number | null,
  othersInRound: number,
): { slotIndex: number; cost: number } | null {
  let best: { slotIndex: number; cost: number } | null = null;
  const cursorDay = context.slots[cursor]?.dayNumber ?? 0;
  const anchorDay = targetDay === null ? cursorDay : Math.max(targetDay, cursorDay);
  let day = cursorDay;
  let freeEarlierToday = 0;
  for (let index = cursor; index < context.slots.length; index += 1) {
    const slot = context.slots[index];
    const dayCost = DAY_COST * Math.abs(slot.dayNumber - anchorDay);
    // Past the anchor costs only grow (the rest are never negative); one day of margin
    // covers slots from several zones interleaving.
    if (best && slot.dayNumber > anchorDay && dayCost > best.cost + DAY_COST) break;
    if (slot.dayNumber !== day) {
      day = slot.dayNumber;
      freeEarlierToday = 0;
    }
    if (!isSlotFree(context, index)) continue;
    const wasted = Math.max(0, freeEarlierToday - othersInRound);
    freeEarlierToday += 1;
    const costA = teamCost(context, matchup.teamA, matchup.teamB, slot);
    if (costA === null) continue;
    const costB = teamCost(context, matchup.teamB, matchup.teamA, slot);
    if (costB === null) continue;
    const cost = dayCost + WASTED_SLOT_COST * wasted + costA + costB;
    if (!best || cost < best.cost) best = { slotIndex: index, cost };
  }
  return best;
}

function place(context: Context, matchup: Matchup, slotIndex: number) {
  const slot = context.slots[slotIndex];
  context.taken[slotIndex] = true;
  for (const [team, opponent] of [
    [matchup.teamA, matchup.teamB],
    [matchup.teamB, matchup.teamA],
  ]) {
    const state = context.teams.get(team) as TeamState;
    const appearance = {
      opponent,
      startMs: slot.startMs,
      endMs: slot.endMs,
      fieldId: slot.fieldId,
    };
    addAppearance(state, appearance, slot.dayNumber, slot.weekKey);
    state.fieldUse.set(slot.fieldId, (state.fieldUse.get(slot.fieldId) ?? 0) + 1);
    state.startTimeUse.set(slot.time, (state.startTimeUse.get(slot.time) ?? 0) + 1);
  }
  context.minimumDoubleheaders = Math.min(
    ...[...context.teams.values()].map((state) => state.doubleheaders),
  );
}

export function placeMatchups(
  rounds: Matchup[][],
  slots: PlacementSlot[],
  teamIds: string[],
  booked: BookedGame[],
  fields: ScheduleField[],
  maxGamesPerWeek: number | null,
  pass: PlacementPass,
): PlacementResult {
  const teams = initialTeamStates(teamIds, booked, fields);
  const context: Context = {
    slots,
    taken: slots.map(() => false),
    teams,
    maxGamesPerWeek,
    pass,
    minimumDoubleheaders: Math.min(...[...teams.values()].map((state) => state.doubleheaders)),
  };
  const placed: PlacementResult['placed'] = [];
  const unplaced: Matchup[] = [];
  let cursor = 0;
  const playDays = playDaysOf(slots);

  for (const [roundIndex, round] of rounds.entries()) {
    const targetDay = pass.spread ? roundTargetDay(roundIndex, rounds.length, playDays) : null;
    let remaining = [...round];
    let lastPlacedIndex = -1;
    // Each step places the matchup whose best slot is cheapest, so the round
    // chooses which of its matchups takes a contested slot.
    while (remaining.length > 0) {
      let choice: { position: number; slotIndex: number; cost: number } | null = null;
      const stillPlaceable: Matchup[] = [];
      for (const matchup of remaining) {
        const best = bestSlotFor(context, matchup, cursor, targetDay, remaining.length - 1);
        if (!best) {
          unplaced.push(matchup);
          continue;
        }
        stillPlaceable.push(matchup);
        const isBetter =
          !choice ||
          best.cost < choice.cost ||
          (best.cost === choice.cost && best.slotIndex < choice.slotIndex);
        if (isBetter)
          choice = {
            position: stillPlaceable.length - 1,
            slotIndex: best.slotIndex,
            cost: best.cost,
          };
      }
      if (!choice) break;
      const matchup = stillPlaceable[choice.position];
      place(context, matchup, choice.slotIndex);
      placed.push({ matchup, slotIndex: choice.slotIndex });
      lastPlacedIndex = Math.max(lastPlacedIndex, choice.slotIndex);
      remaining = stillPlaceable.filter((_, position) => position !== choice?.position);
    }
    if (lastPlacedIndex >= 0) cursor = lastPlacedIndex + 1;
  }

  const doubleheadersByTeam = new Map([...teams].map(([id, state]) => [id, state.doubleheaders]));
  return { placed, unplaced, doubleheadersByTeam };
}
