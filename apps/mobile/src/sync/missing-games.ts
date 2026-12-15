/**
 * Games the device holds unsynced writes for but the server no longer shows
 * this account (deleted, or a team the user left). Their writes can never
 * land: the plain event upsert is refused under RLS, and a tournament
 * game's start RPC answers "Game not found" (P0002). Asking up front lets
 * the push hold every write of those games, events and lineups alike,
 * without failing the cycle for the games that still exist.
 *
 * A lookup that fails decides nothing (an empty set), never "every game is
 * missing": holding is only an optimization here, and the per-game refusal
 * handling in the push still catches what this misses.
 */

export const MISSING_GAME_LOOKUP_CHUNK = 100;

export type VisibleGamesFetch = (
  gameIds: string[],
) => Promise<{ data: Array<{ id: string }> | null; error: { message: string } | null }>;

export async function findGamesMissingOnServer(
  gameIds: Iterable<string>,
  fetchVisible: VisibleGamesFetch,
): Promise<Set<string>> {
  const wanted = [...new Set(gameIds)];
  if (wanted.length === 0) return new Set();
  const seen = new Set<string>();
  try {
    for (let start = 0; start < wanted.length; start += MISSING_GAME_LOOKUP_CHUNK) {
      const chunk = wanted.slice(start, start + MISSING_GAME_LOOKUP_CHUNK);
      const { data, error } = await fetchVisible(chunk);
      if (error || !data) {
        console.warn('sync: could not check which games still exist; holding nothing up front', error?.message);
        return new Set();
      }
      for (const row of data) seen.add(row.id);
    }
  } catch (err) {
    console.warn('sync: could not check which games still exist; holding nothing up front', err);
    return new Set();
  }
  return new Set(wanted.filter((id) => !seen.has(id)));
}

export const DELETED_GAME_LOOKUP_CHUNK = 500;

export type DeletedGamesFetch = (
  gameIds: string[],
) => Promise<{ data: string[] | null; error: { message: string } | null }>;

/**
 * Of these game ids, those with no games row on the server at all
 * (`deleted_game_ids`), as opposed to games hidden from this account. Null
 * when any lookup failed: an unanswered question confirms no deletion.
 */
export async function findDeletedGames(
  gameIds: Iterable<string>,
  fetchDeleted: DeletedGamesFetch,
): Promise<Set<string> | null> {
  const wanted = [...new Set(gameIds)];
  const deleted = new Set<string>();
  if (wanted.length === 0) return deleted;
  try {
    for (let start = 0; start < wanted.length; start += DELETED_GAME_LOOKUP_CHUNK) {
      const { data, error } = await fetchDeleted(wanted.slice(start, start + DELETED_GAME_LOOKUP_CHUNK));
      if (error || !Array.isArray(data)) {
        console.warn('sync: could not check which games were deleted; confirming none this cycle', error?.message);
        return null;
      }
      for (const id of data) deleted.add(id);
    }
  } catch (err) {
    console.warn('sync: could not check which games were deleted; confirming none this cycle', err);
    return null;
  }
  return deleted;
}
