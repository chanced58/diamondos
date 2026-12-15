/**
 * Keeps a pull's change set from both writing and deleting the same row.
 *
 * Deletion reconciliation runs after the pull has read its rows, so a game
 * deleted on the server in between can have a row pulled as updated and
 * also cascaded as deleted. WatermelonDB prepares the update and then throws
 * deleting the same model, failing the whole pull (and the uploads of every
 * other game with it). A row being deleted therefore leaves the updates, and
 * so does every pulled row under a game being removed: its game is going, so
 * the row would only be left behind on the device.
 */

interface PulledRow {
  id: unknown;
  game_remote_id?: unknown;
}

interface TableChange<Row extends PulledRow> {
  created: Row[];
  updated: Row[];
  deleted: string[];
}

/** Tables whose rows belong to a game through `game_remote_id`. */
export const GAME_CHILD_TABLES: ReadonlySet<string> = new Set([
  'game_events',
  'game_lineups',
  'opponent_game_lineups',
]);

export function dropRowsBeingDeleted<Changes extends Record<string, TableChange<PulledRow>>>(
  changes: Changes,
  removedGameIds: ReadonlySet<string>,
): Changes {
  const result = {} as Record<string, TableChange<PulledRow>>;
  for (const [table, change] of Object.entries(changes)) {
    const deleted = new Set(change.deleted);
    const isGameChild = GAME_CHILD_TABLES.has(table);
    const keep = (row: PulledRow) =>
      !deleted.has(String(row.id)) && !(isGameChild && removedGameIds.has(String(row.game_remote_id)));
    result[table] = { created: change.created.filter(keep), updated: change.updated.filter(keep), deleted: change.deleted };
  }
  return result as Changes;
}
