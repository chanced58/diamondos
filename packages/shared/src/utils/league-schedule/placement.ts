import type { Matchup } from './matchups';
import { playDaysOf, roundTargetDay, type PlacementSlot } from './placement-slots';
import {
  DAY_COST,
  ORIGINAL_WASTED_SLOT_COST,
  WASTED_SLOT_COST,
  fieldShare,
  isSlotFree,
  teamCost,
  type PlacementContext as Context,
  type PlacementPass,
} from './slot-costs';
import { addAppearance, initialTeamStates, type TeamState } from './team-state';
import type { BookedGame, ScheduleField } from './types';

export type { PlacementPass } from './slot-costs';

/**
 * One greedy placement pass: rounds in order, slots in time order, each matchup
 * into its lowest-cost legal slot. `generate.ts` runs it with and without
 * spreading and doubleheaders and keeps the best result.
 */

export type PlacementResult = {
  placed: { matchup: Matchup; slotIndex: number }[];
  unplaced: Matchup[];
  doubleheadersByTeam: Map<string, number>;
  /** Each team's doubleheader week keys, one per doubleheader, in order. */
  doubleheaderWeeksByTeam: Map<string, string[]>;
};

/**
 * The matchup's cheapest legal slot at or after the cursor, costed by distance
 * from `targetDay` (never before the cursor's day); `othersInRound` can still
 * fill slots it skips.
 */
type SlotChoice = {
  slotIndex: number;
  cost: number;
  /** The free slots skipped earlier that day, and how many of them counted as wasted. */
  freeEarlierToday: number;
  wasted: number;
  /** The slot's field share, the tie-break between equal slots at one start. */
  share: number;
  /** Whether another slot at the same start cost the same, so the share decided it. */
  tied: boolean;
};

function bestSlotFor(
  context: Context,
  matchup: Matchup,
  cursor: number,
  targetDay: number | null,
  othersInRound: number,
): SlotChoice | null {
  let best: SlotChoice | null = null;
  const cursorDay = context.slots[cursor]?.dayNumber ?? 0;
  const anchorDay = targetDay === null ? cursorDay : Math.max(targetDay, cursorDay);
  const wastedSlotCost = context.compactDays ? WASTED_SLOT_COST : ORIGINAL_WASTED_SLOT_COST;
  let day = cursorDay;
  let startMs = Number.NaN;
  // Free slots scanned so far today, and those with a start earlier than this slot's.
  let freeToday = 0;
  let freeEarlierStarts = 0;
  for (let index = cursor; index < context.slots.length; index += 1) {
    const slot = context.slots[index];
    const dayCost = DAY_COST * Math.abs(slot.dayNumber - anchorDay);
    // Past the anchor costs only grow (the rest are never negative); one day of margin
    // covers slots from several zones interleaving.
    if (best && slot.dayNumber > anchorDay && dayCost > best.cost + DAY_COST) break;
    if (slot.dayNumber !== day) {
      day = slot.dayNumber;
      freeToday = 0;
    }
    if (slot.startMs !== startMs) {
      startMs = slot.startMs;
      freeEarlierStarts = freeToday;
    }
    if (!isSlotFree(context, index)) continue;
    const freeEarlierToday = context.compactDays ? freeEarlierStarts : freeToday;
    freeToday += 1;
    const wasted = Math.max(0, freeEarlierToday - othersInRound);
    const costA = teamCost(context, matchup.teamA, matchup.teamB, slot);
    if (costA === null) continue;
    const costB = teamCost(context, matchup.teamB, matchup.teamA, slot);
    if (costB === null) continue;
    const cost = dayCost + wastedSlotCost * wasted + costA + costB;
    const share = fieldShare(context, slot.fieldId);
    if (!best || cost < best.cost) {
      best = { slotIndex: index, cost, freeEarlierToday, wasted, share, tied: false };
    } else if (cost === best.cost && slot.startMs === context.slots[best.slotIndex].startMs) {
      // The field share breaks a tie between slots at the same start, nothing else.
      if (share < best.share)
        best = { slotIndex: index, cost, freeEarlierToday, wasted, share, tied: true };
      else best.tied = true;
    }
  }
  return best;
}

/**
 * After a game goes into `placedIndex`, drops the cached choices that may no
 * longer be the cheapest, so placement matches a fresh search at every step
 * (checked against one in placement.test.ts). Within a round no team plays
 * twice, so the others' team costs are unchanged. At least one matchup fewer is
 * left (more when some became unplaceable), so a slot's wasted count can only
 * rise; later starts the same day also stop counting the taken slot as skipped,
 * which offsets one of that (under the original rules, later slots by index).
 * Only the placed game's field rises in the field-share tie-break, which can
 * matter only to a choice on that field that won a tie. Every cost and share
 * stays the same or rises, so any other cached choice whose own wasted count,
 * and so its cost, is unchanged is still the cheapest. A slot
 * that overlaps others, or a change in the league's fewest doubleheaders,
 * clears all.
 */
function dropStaleChoices(
  cache: Map<Matchup, SlotChoice>,
  context: Context,
  placedIndex: number,
  othersInRound: number,
  minimumChanged: boolean,
) {
  const placedSlot = context.slots[placedIndex];
  if (minimumChanged || placedSlot.overlapping.length > 0) {
    cache.clear();
    return;
  }
  for (const [matchup, choice] of cache) {
    const slot = context.slots[choice.slotIndex];
    const shareMayDecide = choice.tied && slot.fieldId === placedSlot.fieldId;
    if (choice.slotIndex === placedIndex || shareMayDecide) {
      cache.delete(matchup);
      continue;
    }
    const later = context.compactDays
      ? slot.startMs > placedSlot.startMs
      : choice.slotIndex > placedIndex;
    const sameDayLater = later && slot.dayRunStart === placedSlot.dayRunStart;
    if (sameDayLater) choice.freeEarlierToday -= 1;
    if (Math.max(0, choice.freeEarlierToday - othersInRound) !== choice.wasted)
      cache.delete(matchup);
  }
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
  context.fieldGames.set(slot.fieldId, (context.fieldGames.get(slot.fieldId) ?? 0) + 1);
}

/** The first slot starting with the slot at `index`: the next round may still use the others. */
function firstSlotStartingWith(slots: PlacementSlot[], index: number): number {
  let first = index;
  while (first > 0 && slots[first - 1].startMs === slots[index].startMs) first -= 1;
  return first;
}

export function placeMatchups(
  rounds: Matchup[][],
  slots: PlacementSlot[],
  teamIds: string[],
  booked: BookedGame[],
  fields: ScheduleField[],
  maxGamesPerWeek: number | null,
  pass: PlacementPass,
  /**
   * Tests turn `reuseChoices` off to check the cache against a fresh search at
   * every step; `compactDays` false places by the original rules (see the context).
   */
  {
    reuseChoices = true,
    compactDays = true,
  }: { reuseChoices?: boolean; compactDays?: boolean } = {},
): PlacementResult {
  const teams = initialTeamStates(teamIds, booked, fields);
  const context: Context = {
    slots,
    taken: slots.map(() => false),
    teams,
    maxGamesPerWeek,
    pass,
    minimumDoubleheaders: Math.min(...[...teams.values()].map((state) => state.doubleheaders)),
    compactDays,
    fieldGames: new Map(slots.map((slot) => [slot.fieldId, 0])),
  };
  const placed: PlacementResult['placed'] = [];
  const unplaced: Matchup[] = [];
  let cursor = 0;
  const playDays = playDaysOf(slots);

  for (const [roundIndex, round] of rounds.entries()) {
    const targetDay = pass.spread ? roundTargetDay(roundIndex, rounds.length, playDays) : null;
    let remaining = [...round];
    let lastPlacedIndex = -1;
    const cache = new Map<Matchup, SlotChoice>();
    // Each step places the matchup whose best slot is cheapest, so the round
    // chooses which of its matchups takes a contested slot.
    while (remaining.length > 0) {
      let choice: { position: number; slotIndex: number; cost: number } | null = null;
      const stillPlaceable: Matchup[] = [];
      for (const matchup of remaining) {
        const best =
          (reuseChoices ? cache.get(matchup) : undefined) ??
          bestSlotFor(context, matchup, cursor, targetDay, remaining.length - 1);
        if (!best) {
          unplaced.push(matchup);
          continue;
        }
        cache.set(matchup, best);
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
      const minimumBefore = context.minimumDoubleheaders;
      place(context, matchup, choice.slotIndex);
      placed.push({ matchup, slotIndex: choice.slotIndex });
      lastPlacedIndex = Math.max(lastPlacedIndex, choice.slotIndex);
      remaining = stillPlaceable.filter((_, position) => position !== choice?.position);
      cache.delete(matchup);
      const minimumChanged = context.minimumDoubleheaders !== minimumBefore;
      dropStaleChoices(cache, context, choice.slotIndex, remaining.length - 1, minimumChanged);
    }
    if (lastPlacedIndex >= 0) {
      cursor = compactDays
        ? Math.max(cursor, firstSlotStartingWith(slots, lastPlacedIndex))
        : lastPlacedIndex + 1;
    }
  }

  const doubleheadersByTeam = new Map([...teams].map(([id, state]) => [id, state.doubleheaders]));
  const doubleheaderWeeksByTeam = new Map(
    [...teams].map(([id, state]) => [id, [...state.doubleheaderWeekList].sort()]),
  );
  return { placed, unplaced, doubleheadersByTeam, doubleheaderWeeksByTeam };
}
