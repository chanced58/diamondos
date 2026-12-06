import type { Database } from '@baseball/database';
import type { SupabaseClient } from '@supabase/supabase-js';

type PlayerSnapshotRow = Database['public']['Tables']['league_player_stat_snapshot']['Row'];

/** PostgREST caps each response (max_rows = 1000), so page until a short page. */
export const PLAYER_SNAPSHOT_PAGE = 1000;

/**
 * Every whole-season player line of a league season. The league home and the League
 * Stats page both rank from it, so they agree on who qualifies.
 */
export async function fetchAllPlayerSnapshots(
  db: SupabaseClient<Database>,
  leagueId: string,
  season: string,
  source: 'live' | 'import',
): Promise<{ data: PlayerSnapshotRow[]; error: { message: string } | null }> {
  const rows: PlayerSnapshotRow[] = [];
  for (let from = 0; ; from += PLAYER_SNAPSHOT_PAGE) {
    const { data, error } = await db
      .from('league_player_stat_snapshot')
      .select('*')
      .eq('league_id', leagueId)
      .eq('season', season)
      .eq('source', source)
      .eq('scope', 'season') // one whole-season line per player
      .order('player_id') // stable across pages: no row skipped or repeated
      .range(from, from + PLAYER_SNAPSHOT_PAGE - 1);
    if (error) return { data: rows, error };
    rows.push(...(data ?? []));
    if (!data || data.length < PLAYER_SNAPSHOT_PAGE) return { data: rows, error: null };
  }
}
