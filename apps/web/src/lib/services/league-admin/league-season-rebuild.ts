import type { Database } from '@baseball/database';
import type { SupabaseClient } from '@supabase/supabase-js';
import { compareSeasonNames } from '@baseball/shared';
import { reportError } from '@/lib/errors/report-error';
import { rebuildImportedSeasonSnapshot } from '@/lib/league-snapshot/imported/rebuild-imported';
import { recomputeLeagueSnapshot } from '@/lib/league-snapshot/recompute';
import type { PlayerLine } from '@/lib/league-home/player-page';
import type { SeasonRow } from '@/lib/league-home/season-view';

/** Shared by the league player services: read a league's snapshot lines and rebuild seasons. */

export const PAGE_SIZE = 1000;
const LINE_COLUMNS =
  'league_id, season, source, scope, player_id, team_id, opponent_team_id, team_name, first_name, last_name, public_opt_out, stats, plate_appearances, innings_pitched_outs';

export async function leagueSeasons(db: SupabaseClient, leagueId: string): Promise<SeasonRow[]> {
  const { data, error } = await db.rpc('league_snapshot_seasons', { p_league_id: leagueId });
  if (error) throw new Error(`season list failed (league=${leagueId}): ${error.message}`);
  return ((data ?? []) as Array<{ season: string; has_live_play: boolean; has_import: boolean }>).map((row) => ({
    season: row.season,
    hasLivePlay: row.has_live_play,
    hasImport: row.has_import,
  }));
}

/** Every snapshot line of these players in the league, page by page past the row cap. */
export async function readLeagueLines(db: SupabaseClient, leagueId: string, playerIds: string[]): Promise<PlayerLine[]> {
  if (playerIds.length === 0) return [];
  const lines: PlayerLine[] = [];
  for (let from = 0; ; ) {
    const { data, error } = await db
      .from('league_player_stat_snapshot')
      .select(LINE_COLUMNS)
      .eq('league_id', leagueId)
      .in('player_id', playerIds)
      .order('season')
      .order('source')
      .order('scope')
      .order('player_id')
      .order('team_id')
      .order('opponent_team_id')
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(`snapshot read failed (league=${leagueId}): ${error.message}`);
    const page = (data ?? []) as PlayerLine[];
    if (page.length === 0) return lines;
    lines.push(...page);
    from += page.length;
  }
}

/** Distinct season names, newest first. */
export function seasonsOf(lines: PlayerLine[]): string[] {
  return [...new Set(lines.map((l) => l.season))].sort(compareSeasonNames);
}

/**
 * Rebuild each season the way it is stored: live rows from games when the
 * season has live play, import rows when it has imports. Returns false when
 * any rebuild failed (reported; the scheduled rebuild finishes it).
 */
export async function rebuildSeasons(db: SupabaseClient, leagueId: string, seasons: string[], actorUserId: string,
  area = 'league.player-merge',
): Promise<boolean> {
  let ok = true;
  let rows: SeasonRow[];
  try {
    rows = await leagueSeasons(db, leagueId);
  } catch (error) {
    reportError(area, error, { userId: actorUserId, details: { leagueId, seasons } });
    return false;
  }
  for (const season of seasons) {
    const row = rows.find((r) => r.season === season);
    // Each source on its own, so a failed live rebuild still lets the imports rebuild.
    const rebuilds: Array<[string, () => Promise<void>]> = [];
    if (row?.hasLivePlay) rebuilds.push(['live', () => recomputeLeagueSnapshot(db as SupabaseClient<Database>, leagueId, season)]);
    if (row?.hasImport) rebuilds.push(['import', () => rebuildImportedSeasonSnapshot(db, leagueId, season)]);
    for (const [source, rebuild] of rebuilds) {
      try {
        await rebuild();
      } catch (error) {
        ok = false;
        reportError(area, error, { userId: actorUserId, details: { leagueId, season, source } });
      }
    }
  }
  return ok;
}

