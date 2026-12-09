import type { Database } from '@baseball/database';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  deriveBattingStats,
  derivePitchingStats,
  filterResetAndReverted,
  EventType,
  type GameEvent,
} from '@baseball/shared';
import { fetchAllEventsForGames } from '@/lib/stats/fetch-events';
import { buildLineupsByGameId } from '@/lib/stats/lineups';
import { resolveLeagueSeasonGameIds } from './season';
import { IN_CHUNK_SIZE, inChunks } from '@/lib/services/chunked-in';
import { buildTeamGameSnapshot, type TeamGameRow } from './team-games';
import { clearLeagueSeasonSnapshots, replaceLeagueSeasonSnapshot } from './write';
import { recomputeScheduledLeagueSnapshot } from './scheduled/recompute-scheduled';
import { statInningsFromSettings } from '@/lib/stats/stat-innings';
import { combinedOptOut, loadActiveMerges, mergeMapForSeason, mergesChangedSince, mergeTargets } from './player-merges';
import { readAllPages } from './scheduled/load-inputs';
import { playerNamesChangedSince, recordPlayerNameReads, type PlayerNameReads } from './player-name-reads';

const NIL = '00000000-0000-0000-0000-000000000000';

// All derivable event types (mirrors compliance's RELEVANT_EVENT_TYPES) so the
// paginated fetch pulls everything the reducers need.
const SNAPSHOT_EVENT_TYPES = [...Object.values(EventType), 'game_reset'] as const;

/** Throw with context if a Supabase query returned an error. */
function assertOk(error: { message: string } | null, what: string, leagueId: string, season: string): void {
  if (error) throw new Error(`recompute ${what} failed (league=${leagueId} season=${season}): ${error.message}`);
}

/**
 * Every registered player's public opt-out in the league, read page by page
 * past the 1,000-row cap, so no opted-out player (or record combined into
 * another) is published for want of their flag. Throws on a read error.
 */
export async function loadLeagueOptOuts(db: SupabaseClient, leagueId: string, season: string): Promise<Map<string, boolean>> {
  const rows = await readAllPages<{ player_id: string; public_opt_out: boolean }>(
    (from, to) =>
      db
        .from('league_players')
        .select('player_id, public_opt_out')
        .eq('league_id', leagueId)
        .order('player_id')
        .range(from, to),
    'league_players',
    leagueId,
    season,
  );
  return new Map(rows.map((row) => [row.player_id, row.public_opt_out]));
}

/**
 * Recompute and replace all four league snapshot tables for one league-season.
 * A league that schedules its own games (`leagues.schedules_games`) is built
 * from its league games (`recomputeScheduledLeagueSnapshot`); every other
 * league from its teams' games, as below. When a player combine is made or
 * undone while it runs, or a player whose name it read is changed (renamed
 * from League Players, say), it rebuilds again, so its write never undoes
 * that change's own rebuild; it throws after MAX_COMBINE_PASSES such passes.
 */
export async function recomputeLeagueSnapshot(
  db: SupabaseClient<Database>,
  leagueId: string,
  season: string,
): Promise<void> {
  for (let pass = 0; pass < MAX_COMBINE_PASSES; pass++) {
    const merges = await loadActiveMerges(db, leagueId);
    const nameReads: PlayerNameReads = new Map();
    await recomputeLeagueSnapshotOnce(db, leagueId, season, nameReads);
    if (await mergesChangedSince(db, leagueId, merges)) continue;
    if (!(await playerNamesChangedSince(db, nameReads, leagueId, season))) return;
  }
  throw new Error(
    `recompute player combines or names kept changing over ${MAX_COMBINE_PASSES} passes (league=${leagueId} season=${season})`,
  );
}

/** Passes before a rebuild gives up on player combines or names changing under it (the scheduled rebuild retries). */
const MAX_COMBINE_PASSES = 5;

async function recomputeLeagueSnapshotOnce(
  db: SupabaseClient<Database>,
  leagueId: string,
  season: string,
  nameReads: PlayerNameReads,
): Promise<void> {
  const { data: league, error: leagueErr } = await db
    .from('leagues')
    .select('schedules_games, scoring_settings')
    .eq('id', leagueId)
    .maybeSingle();
  assertOk(leagueErr, 'leagues', leagueId, season);
  // ERA (player and team) per the league's regulation game: 9 innings in an
  // adult league, 7 by default.
  const statInnings = statInningsFromSettings(league?.scoring_settings);
  if (league?.schedules_games) {
    await recomputeScheduledLeagueSnapshot(db, leagueId, season, statInnings, nameReads);
    return;
  }
  await recomputeTeamGameSnapshot(db, leagueId, season, statInnings, nameReads);
}

/**
 * The snapshot of a league whose teams create their own games: loads the
 * season's games of the active member teams, their events and lineups, and
 * the players credited in them, then builds it with `buildTeamGameSnapshot`
 * (each game credited to the team that played it).
 */
async function recomputeTeamGameSnapshot(
  db: SupabaseClient<Database>,
  leagueId: string,
  season: string,
  statInnings: number,
  nameReads: PlayerNameReads,
): Promise<void> {
  // 1) league member ids — platform teams (team_id) and opponent teams
  //    (opponent_team_id). A row has exactly one of the two set.
  const { data: members, error: membersErr } = await db
    .from('league_members')
    .select('team_id, opponent_team_id, division_id')
    .eq('league_id', leagueId)
    .eq('is_active', true);
  assertOk(membersErr, 'league_members', leagueId, season);
  const memberRows = (members ?? []) as Array<{ team_id: string | null; opponent_team_id: string | null; division_id: string | null }>;
  const teamIds = memberRows.map((m) => m.team_id).filter((t): t is string => Boolean(t));
  const opponentTeamIds = memberRows.map((m) => m.opponent_team_id).filter((t): t is string => Boolean(t));
  // Each member's division, so standings group by division on the public page.
  const divisionOf = new Map<string, string | null>();
  for (const m of memberRows) {
    const id = m.team_id ?? m.opponent_team_id;
    if (id) divisionOf.set(id, m.division_id);
  }
  if (teamIds.length === 0) {
    // No platform teams ⇒ no recorded games ⇒ no inverse opponent records to
    // derive. Clear stale snapshots so the public page doesn't keep serving old
    // standings/leaders (covers opponent-only rosters too).
    await clearLeagueSeasonSnapshots(db, leagueId, season);
    return;
  }
  // 2) games in this league-season
  const gameIds = await resolveLeagueSeasonGameIds(db, teamIds, season);
  const gameIdList = gameIds.length ? gameIds : [NIL];

  // 3) games, team names, opponent names, opt-outs
  const [
    { data: games, error: gamesErr },
    { data: teams, error: teamsErr },
    { data: opponentTeams, error: opponentTeamsErr },
    optOuts,
  ] = await Promise.all([
    db
      .from('games')
      .select('id, team_id, opponent_team_id, home_score, away_score, location_type, neutral_home_team, status, scheduled_at')
      .in('id', gameIdList),
    db.from('teams').select('id, name').in('id', teamIds),
    db.from('opponent_teams').select('id, name').in('id', opponentTeamIds.length ? opponentTeamIds : [NIL]),
    loadLeagueOptOuts(db, leagueId, season),
  ]);
  assertOk(gamesErr, 'games', leagueId, season);
  assertOk(teamsErr, 'teams', leagueId, season);
  assertOk(opponentTeamsErr, 'opponent_teams', leagueId, season);

  // 4) events: paginated fetch (past Supabase's 1000-row cap) + drop
  //    reverted/voided/reset events — same pipeline the compliance stats use.
  const events = filterResetAndReverted(await fetchAllEventsForGames(db, gameIds, SNAPSHOT_EVENT_TYPES)) as unknown as GameEvent[];

  // 5) per-game batting lineup context (home/away + guest exclusion).
  const lineupsByGameId = await buildLineupsByGameId(
    db,
    (games ?? []).map((g) => ({ id: g.id, location_type: g.location_type, neutral_home_team: g.neutral_home_team })),
  );

  // 6) every player credited in the events, whatever team they are on now:
  //    the reducers credit ids without a name list; only `players` rows count
  //    (opponent players and stubs have none).
  //    The season's player combines credit a duplicate's lines to the kept
  //    player, so the kept players' names are read too.
  const mergeMap = mergeMapForSeason(await loadActiveMerges(db, leagueId), season);
  const creditedIds = [
    ...new Set([
      ...deriveBattingStats(events, [], lineupsByGameId).keys(),
      ...derivePitchingStats(events, [], statInnings).keys(),
      ...mergeTargets(mergeMap),
    ]),
  ];
  const playerRows = await inChunks(creditedIds, IN_CHUNK_SIZE, async (chunk) => {
    const { data, error } = await db
      .from('players')
      .select('id, first_name, last_name, is_guest_only, updated_at')
      .in('id', chunk);
    assertOk(error, 'players', leagueId, season);
    return data ?? [];
  });
  recordPlayerNameReads(nameReads, playerRows);

  const snapshot = buildTeamGameSnapshot(
    {
      memberTeamIds: teamIds,
      opponentTeamIds,
      divisionOf,
      teamNames: new Map((teams ?? []).map((t) => [t.id, t.name])),
      opponentNames: new Map((opponentTeams ?? []).map((t) => [t.id, t.name])),
      games: (games ?? []) as TeamGameRow[],
      events,
      lineupsByGameId,
      players: playerRows.map((p) => ({
        id: p.id,
        firstName: p.first_name,
        lastName: p.last_name,
        isGuestOnly: p.is_guest_only,
      })),
      optOut: combinedOptOut(optOuts, mergeMap),
      mergeMap,
    },
    leagueId,
    season,
    statInnings,
  );

  // 7) replace snapshot rows for this league-season.
  await replaceLeagueSeasonSnapshot(db, leagueId, season, snapshot);
}
