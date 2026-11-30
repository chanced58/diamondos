import type { PlacementSlot } from './placement-slots';
import type { TeamState } from './team-state';

/** What a slot costs a matchup during placement, and whether it is legal at all. */

/** Cost per day a game lands away from its round's target day. */
export const DAY_COST = 100;
const FIELD_USE_COST = 1;
const START_TIME_USE_COST = 1;
/**
 * Per free slot with an earlier start the same day that the rest of the round
 * cannot fill: the next round starts at this round's last start time, so it is
 * lost, and the day would not be compact. It outweighs the per-team field and
 * start-time costs, so spreading a team never opens a gap in a day.
 */
export const WASTED_SLOT_COST = 50;
/**
 * Per league game a field has had beyond the least-used field, up to the cap, so
 * fields share the games; the cap keeps it below one wasted slot, so the day
 * stays compact.
 */
const FIELD_SHARE_COST = 3;
const FIELD_SHARE_CAP = 3;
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
  /** Base cost per team doubling up (100 is a day of waiting). */
  doubleheaderCost: number;
  /** Scales the cost of an uneven or consecutive-week doubleheader. */
  fairness: number;
};

export type PlacementContext = {
  slots: PlacementSlot[];
  taken: boolean[];
  teams: Map<string, TeamState>;
  maxGamesPerWeek: number | null;
  pass: PlacementPass;
  minimumDoubleheaders: number;
  /** League games so far on each field that has slots, and the fewest on any of them. */
  fieldGames: Map<string, number>;
  minimumFieldGames: number;
};

export function fieldShareCost(context: PlacementContext, fieldId: string): number {
  const beyondLeast = (context.fieldGames.get(fieldId) ?? 0) - context.minimumFieldGames;
  return FIELD_SHARE_COST * Math.min(FIELD_SHARE_CAP, beyondLeast);
}

/** The cost one team adds to a slot, or null when the slot is illegal for it. */
export function teamCost(
  context: PlacementContext,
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
  cost += pass.doubleheaderCost;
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

export function isSlotFree(context: PlacementContext, index: number): boolean {
  return (
    !context.taken[index] &&
    context.slots[index].overlapping.every((other) => !context.taken[other])
  );
}
