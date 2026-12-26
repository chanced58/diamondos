/**
 * Who may enter the game through the web scorer's substitution and lineup
 * adjustment pickers. The pickers and their submit handlers share these, so a
 * selection made before a live update (another scorer's sub arriving over
 * Realtime) is checked again against the current lineup.
 */

/**
 * The players already in the game: the batting order with in-game subs folded
 * in, plus our non-batting rows (a DH-game pitcher), which have no batting
 * slot to substitute through.
 */
export function substitutionLineupIds(
  battingSlots: ReadonlyArray<{ playerId: string | null }>,
  nonBattingIds: ReadonlyArray<string> = [],
): Set<string> {
  const ids = new Set<string>(nonBattingIds);
  for (const slot of battingSlots) {
    if (slot.playerId) ids.add(slot.playerId);
  }
  return ids;
}

/**
 * Why a player can't come in as a substitute (already in the game, or a
 * dropped batter, out for the rest of the game), or null when he can.
 */
export function incomingSubstituteRefusal(
  playerId: string,
  lineupIds: ReadonlySet<string>,
  droppedIds: ReadonlyArray<string>,
): 'in_game' | 'dropped' | null {
  if (lineupIds.has(playerId)) return 'in_game';
  if (droppedIds.includes(playerId)) return 'dropped';
  return null;
}

/**
 * Roster players Add Batter may append: never in the order (active, a
 * starting slot or an earlier addition) and not dropped, which also covers a
 * pinch hitter who entered and was later dropped.
 */
export function lineupExtensionCandidates<P extends { id: string | null }>(
  roster: ReadonlyArray<P>,
  exclusions: {
    activeIds: ReadonlySet<string>;
    historicalIds: ReadonlySet<string>;
    droppedIds: ReadonlyArray<string>;
  },
): Array<P & { id: string }> {
  return roster.filter(
    (player): player is P & { id: string } =>
      player.id !== null &&
      !exclusions.activeIds.has(player.id) &&
      !exclusions.historicalIds.has(player.id) &&
      !exclusions.droppedIds.includes(player.id),
  );
}
