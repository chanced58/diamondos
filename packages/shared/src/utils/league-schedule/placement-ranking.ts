import type { PlacementResult } from './placement';
import type { PlacementSlot } from './placement-slots';

/** How placement results rank against each other, from the goals that matter most. */

function doubleheaderSpread(result: PlacementResult): number {
  const counts = [...result.doubleheadersByTeam.values()];
  return counts.length === 0 ? 0 : Math.max(...counts) - Math.min(...counts);
}

export function totalDoubleheaders(result: PlacementResult): number {
  return [...result.doubleheadersByTeam.values()].reduce((sum, count) => sum + count, 0);
}

const MS_PER_WEEK = 7 * 24 * 60 * 60 * 1000;

/**
 * Breaches of "never the same team in consecutive weeks while another team has
 * had fewer": for each team's doubleheader in the week after its previous one,
 * one per other team that had fewer doubleheaders before that week.
 */
function consecutiveWeekBreaches(result: PlacementResult): number {
  let breaches = 0;
  const weeksByTeam = [...result.doubleheaderWeeksByTeam];
  for (const [team, weeks] of weeksByTeam) {
    for (let index = 1; index < weeks.length; index += 1) {
      if (Date.parse(weeks[index]) - Date.parse(weeks[index - 1]) !== MS_PER_WEEK) continue;
      for (const [otherTeam, otherWeeks] of weeksByTeam) {
        if (otherTeam === team) continue;
        if (otherWeeks.filter((week) => week < weeks[index]).length < index) breaches += 1;
      }
    }
  }
  return breaches;
}

/** Unfairness: consecutive-week breaches plus how far the counts spread beyond one. */
function doubleheaderUnfairness(result: PlacementResult): number {
  return consecutiveWeekBreaches(result) + Math.max(0, doubleheaderSpread(result) - 1);
}

/** Negative when `candidate` ranks above `best`: fewest unplaced, then the fairest, fewest and most even doubleheaders. */
function compareResults(candidate: PlacementResult, best: PlacementResult): number {
  return (
    candidate.unplaced.length - best.unplaced.length ||
    doubleheaderUnfairness(candidate) - doubleheaderUnfairness(best) ||
    totalDoubleheaders(candidate) - totalDoubleheaders(best) ||
    doubleheaderSpread(candidate) - doubleheaderSpread(best)
  );
}

/** Fewest unplaced always wins; then the fairest doubleheaders, the fewest, the most even. */
export function isBetter(candidate: PlacementResult, best: PlacementResult): boolean {
  return compareResults(candidate, best) < 0;
}

/**
 * Free slots that start before the last game of their day: each one means a
 * day that is not compact.
 */
function gaps(result: PlacementResult, slots: PlacementSlot[]): number {
  const used = new Set(result.placed.map((game) => game.slotIndex));
  const lastStartByDay = new Map<number, number>();
  for (const index of used) {
    const { dayNumber, startMs } = slots[index];
    lastStartByDay.set(dayNumber, Math.max(lastStartByDay.get(dayNumber) ?? startMs, startMs));
  }
  return slots.filter(
    (slot, index) =>
      !used.has(index) && slot.startMs < (lastStartByDay.get(slot.dayNumber) ?? -Infinity),
  ).length;
}

/** Games on the busiest field minus games on the least busy one. */
function fieldImbalance(result: PlacementResult, slots: PlacementSlot[]): number {
  const perField = new Map(slots.map((slot) => [slot.fieldId, 0]));
  for (const { slotIndex } of result.placed) {
    const { fieldId } = slots[slotIndex];
    perField.set(fieldId, (perField.get(fieldId) ?? 0) + 1);
  }
  const counts = [...perField.values()];
  return counts.length === 0 ? 0 : Math.max(...counts) - Math.min(...counts);
}

/** `isBetter`, then the more compact days, then the more even use of fields. */
export function isBetterOverall(
  candidate: PlacementResult,
  best: PlacementResult,
  slots: PlacementSlot[],
): boolean {
  const ranked =
    compareResults(candidate, best) ||
    gaps(candidate, slots) - gaps(best, slots) ||
    fieldImbalance(candidate, slots) - fieldImbalance(best, slots);
  return ranked < 0;
}
