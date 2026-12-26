/**
 * Roster players the scorer's Add Batter modal may append to the order. The
 * extension rules (`handleAddBatter`, via `getLineupExtensionHistory`) refuse
 * anyone in the order, anyone who has held a slot this game (a starter
 * replaced by a pinch hitter included) and a dropped batter, so the modal
 * leaves them out to match the Subs sheet's Add Batter list.
 */
export function addBatterCandidates<P extends { id: string }>(
  roster: ReadonlyArray<P>,
  exclusions: {
    battingOrderIds: ReadonlyArray<string>;
    droppedIds: ReadonlyArray<string>;
    historyIds: Iterable<string>;
  },
): P[] {
  const excluded = new Set<string>([
    ...exclusions.battingOrderIds,
    ...exclusions.droppedIds,
    ...exclusions.historyIds,
  ]);
  return roster.filter((player) => !excluded.has(player.id));
}
