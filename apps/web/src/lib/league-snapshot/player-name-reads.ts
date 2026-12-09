import type { SupabaseClient } from '@supabase/supabase-js';
import { IN_CHUNK_SIZE, inChunks } from '@/lib/services/chunked-in';

/**
 * The `players.updated_at` of every player whose name a rebuild pass read, by
 * player id. `trg_players_touch_updated_at` sets it on every update of the
 * row, so a rename (League Players' Details, a combine keeping the history
 * name) always moves it.
 */
export type PlayerNameReads = Map<string, string>;

/** Records the `updated_at` of the players rows a pass read names from. No recorder, nothing kept. */
export function recordPlayerNameReads(
  reads: PlayerNameReads | undefined,
  rows: ReadonlyArray<{ id: string; updated_at?: string | null }>,
): void {
  if (!reads) return;
  for (const row of rows) reads.set(row.id, row.updated_at ?? '');
}

/**
 * Whether any player whose name a pass read was changed since (a different
 * `updated_at`; a deleted row counts as unchanged, since no line can carry
 * it). A rebuild that wrote a name read before a rename rebuilds again, so
 * its stale write never outlives the rename's own rebuild. Compares the
 * database's own timestamps, so no clock skew between hosts matters. Throws
 * with the league and season on a read error.
 */
export async function playerNamesChangedSince(
  db: SupabaseClient,
  reads: PlayerNameReads,
  leagueId: string,
  season: string,
): Promise<boolean> {
  const rows = await inChunks([...reads.keys()], IN_CHUNK_SIZE, async (chunk) => {
    const { data, error } = await db.from('players').select('id, updated_at').in('id', chunk);
    if (error) {
      throw new Error(`player name check failed (league=${leagueId} season=${season}): ${error.message}`);
    }
    return (data ?? []) as Array<{ id: string; updated_at: string | null }>;
  });
  return rows.some((row) => reads.get(row.id) !== (row.updated_at ?? ''));
}
