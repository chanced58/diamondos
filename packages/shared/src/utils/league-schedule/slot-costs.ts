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
 * start-time costs, so spreading a team never opens a gap in a day. Against
 * DAY_COST (100), three wasted slots outweigh moving the game a day.
 */
export const WASTED_SLOT_COST = 50;
/** The wasted-slot cost of the original placement rules (see `compactDays`). */
export const ORIGINAL_WASTED_SLOT_COST = 10;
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
  /**
   * True: the next round may use slots at the start time of this round's last
   * game, only earlier starts count as wasted, and fields share the games. False:
   * the original rules (next round after the last game's slot, every earlier
   * slot counts as wasted, at the original cost, no field sharing).
   */
  compactDays: boolean;
  /** League games so far on each field. */
  fieldGames: Map<string, number>;
};

/**
 * How many league games a field has had: the tie-break between slots that start
 * at the same instant and cost the same, so it never changes a game's day or
 * start time. Fields in different time zones rarely share a start instant, so
 * they are balanced only where they do.
 */
export function fieldShare(context: PlacementContext, fieldId: string): number {
  return context.compactDays ? (context.fieldGames.get(fieldId) ?? 0) : 0;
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
  // Each game is keyed by its own field's local day, and zone offsets span 26
  // hours, so one instant can fall on local days up to two apart.
  for (let day = slot.dayNumber - 2; day <= slot.dayNumber + 2; day += 1) {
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
