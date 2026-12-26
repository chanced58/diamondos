import type { SupabaseClient } from '@supabase/supabase-js';
import {
  EventType,
  filterResetAndReverted,
  isFinishedBook,
  isImportedBook,
  type BattingLineupContext,
  type ManualBattingLine,
  type ReconciliationOverride,
  type ScoreConflict,
} from '@baseball/shared';
import { combinedOptOut, loadActiveMerges, mergeMapForSeason, mergeTargets } from '../player-merges';
import { recordPlayerNameReads, type PlayerNameReads } from '../player-name-reads';
import { IN_CHUNK_SIZE, inChunks } from '@/lib/services/chunked-in';
import { fetchAllEventsForGames } from '@/lib/stats/fetch-events';
import { lineupContextsFromRows, type LineupRow } from '@/lib/stats/lineups';
import {
  buildLeagueGameSideMaps,
  type LeagueGameSideMaps,
  type RosterRecordRow,
} from '@/lib/league-games/side-maps';

/** Every event type, so the paginated fetch pulls everything the reducers need. */
const SNAPSHOT_EVENT_TYPES = [...Object.values(EventType), 'game_reset'] as const;

/** One team's `games` row of a league game. */
export interface LeagueGameTeamRow {
  id: string;
  team_id: string;
  status: string;
  result_source: string | null;
  home_score: number | null;
  away_score: number | null;
  location_type: string;
  neutral_home_team: string | null;
  opponent_team_id: string | null;
}

/** One team's book of a league game. */
export interface LeagueGameBook {
  row: LeagueGameTeamRow;
  /** Completed by its own team (no written league result on it). */
  finished: boolean;
  /** Events on the row before reverted and reset ones are dropped; read only for a finished book. */
  eventCount: number;
  /** Active events, in sequence order; read only for a finished book. */
  events: Record<string, unknown>[];
  /** The book is a GameChanger import (`isImportedBook`); false for an unfinished book. */
  imported: boolean;
  /** The team's own lineup for the book (home/away and guests left out of stats). */
  lineup: BattingLineupContext | undefined;
}

export interface LeagueGameManualResult {
  kind: 'final' | 'box' | 'batting' | 'forfeit';
  homeRuns: number | null;
  awayRuns: number | null;
  forfeitWinnerTeamId: string | null;
}

/** A hand-entered batting line and the team the player batted for. */
export interface TeamManualBattingLine extends ManualBattingLine {
  teamId: string;
}

export interface ScheduledLeagueGame {
  id: string;
  homeTeamId: string;
  awayTeamId: string;
  scheduledAt: string;
  home: LeagueGameBook | null;
  away: LeagueGameBook | null;
  reconciliation: { conflicts: ScoreConflict[]; overrides: ReconciliationOverride[] } | null;
  manual: LeagueGameManualResult | null;
  manualLines: TeamManualBattingLine[];
  sideMaps: LeagueGameSideMaps;
}

export interface ScheduledLeagueInputs {
  /** Active league member teams (seeded into the standings). */
  memberTeamIds: string[];
  divisionOf: Map<string, string | null>;
  teamNames: Map<string, string>;
  /** Every player who can be credited in these games, for names. */
  players: { id: string; firstName: string; lastName: string }[];
  /** Opt-outs, already combined (`combinedOptOut`) for the season's player combines. */
  optOut: Map<string, boolean>;
  /** The season's league games that aren't cancelled, oldest first. */
  games: ScheduledLeagueGame[];
  /** The season's player combines, duplicate id → kept id (`mergeMapForSeason`); absent = none. */
  mergeMap?: ReadonlyMap<string, string>;
}

interface LeagueGameRow {
  id: string;
  home_team_id: string;
  away_team_id: string;
  home_game_id: string | null;
  away_game_id: string | null;
  scheduled_at: string;
}

interface ManualLineRow {
  league_game_id: string;
  team_id: string;
  player_id: string;
  ab: number;
  r: number;
  h: number;
  doubles: number;
  triples: number;
  hr: number;
  rbi: number;
  bb: number;
  so: number;
  hbp: number;
  sf: number;
  sb: number;
}

interface PlayerRow {
  id: string;
  team_id: string | null;
  first_name: string;
  last_name: string;
  updated_at: string;
}

type QueryResult = { data: unknown; error: { message: string } | null };

/** PostgREST caps each response at 1000 rows (`max_rows`), so list reads page until a short page. */
export const SNAPSHOT_READ_PAGE = 1000;
/** Upper bound on pages for one read; past it the read throws rather than return part of the rows. */
const MAX_READ_PAGES = 200;

function rowsOf<T>(result: QueryResult, what: string, leagueId: string, season: string): T[] {
  if (result.error) {
    throw new Error(`snapshot ${what} load failed (league=${leagueId} season=${season}): ${result.error.message}`);
  }
  return (result.data ?? []) as T[];
}

/**
 * Every row of a list read, paging with `.range` (the query must order by a
 * unique column so no row is skipped or repeated). Throws on an error, and
 * when the rows run past MAX_READ_PAGES pages.
 */
export async function readAllPages<T>(
  page: (from: number, to: number) => PromiseLike<QueryResult>,
  what: string,
  leagueId: string,
  season: string,
): Promise<T[]> {
  const all: T[] = [];
  for (let index = 0; index < MAX_READ_PAGES; index++) {
    const from = index * SNAPSHOT_READ_PAGE;
    const rows = rowsOf<T>(await page(from, from + SNAPSHOT_READ_PAGE - 1), what, leagueId, season);
    Array.prototype.push.apply(all, rows);
    if (rows.length < SNAPSHOT_READ_PAGE) return all;
  }
  throw new Error(
    `snapshot ${what} load exceeded ${MAX_READ_PAGES} pages (league=${leagueId} season=${season})`,
  );
}

function addTo(map: Map<string, Set<string>>, key: string, value: string): void {
  const set = map.get(key) ?? new Set<string>();
  set.add(value);
  map.set(key, set);
}

function groupBy<T>(items: readonly T[], keyOf: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    const group = groups.get(key) ?? [];
    group.push(item);
    groups.set(key, group);
  }
  return groups;
}

function toManualLine(row: ManualLineRow): TeamManualBattingLine {
  return {
    teamId: row.team_id,
    playerId: row.player_id,
    ab: row.ab,
    r: row.r,
    h: row.h,
    doubles: row.doubles,
    triples: row.triples,
    hr: row.hr,
    rbi: row.rbi,
    bb: row.bb,
    so: row.so,
    hbp: row.hbp,
    sf: row.sf,
    sb: row.sb,
  };
}

/**
 * Everything the league snapshot needs for a league that schedules its own
 * games: the season's league games that aren't cancelled, both teams' rows,
 * the events of every finished book, reconciliations, hand-entered results
 * and lines, the id maps for both books (built from bulk reads rather than one
 * `loadSideIdMaps` per game), team names, player names and opt-outs. Throws
 * with the league and season on any query error.
 */
export async function loadScheduledLeagueInputs(
  db: SupabaseClient,
  leagueId: string,
  season: string,
  nameReads?: PlayerNameReads,
): Promise<ScheduledLeagueInputs> {
  const check = <T>(result: QueryResult, what: string) => rowsOf<T>(result, what, leagueId, season);
  const readAll = <T>(what: string, page: (from: number, to: number) => PromiseLike<QueryResult>) =>
    readAllPages<T>(page, what, leagueId, season);

  const [membersResult, leagueGameRows, optOutRows, merges] = await Promise.all([
    db.from('league_members').select('team_id, division_id').eq('league_id', leagueId).eq('is_active', true),
    readAll<LeagueGameRow>('league_games', (from, to) =>
      db
        .from('league_games')
        .select('id, home_team_id, away_team_id, home_game_id, away_game_id, scheduled_at')
        .eq('league_id', leagueId)
        .eq('season', season)
        .neq('status', 'cancelled')
        .order('id')
        .range(from, to),
    ),
    readAll<{ player_id: string; public_opt_out: boolean }>('league_players', (from, to) =>
      db
        .from('league_players')
        .select('player_id, public_opt_out')
        .eq('league_id', leagueId)
        .order('player_id')
        .range(from, to),
    ),
    loadActiveMerges(db, leagueId),
  ]);
  const members = check<{ team_id: string | null; division_id: string | null }>(membersResult, 'league_members')
    .filter((member): member is { team_id: string; division_id: string | null } => member.team_id !== null);
  const leagueGames = leagueGameRows.sort(
    (a, b) => a.scheduled_at.localeCompare(b.scheduled_at) || a.id.localeCompare(b.id),
  );
  const mergeMap = mergeMapForSeason(merges, season);
  const optOut = combinedOptOut(new Map(optOutRows.map((row) => [row.player_id, row.public_opt_out])), mergeMap);

  const memberTeamIds = members.map((member) => member.team_id);
  const divisionOf = new Map(members.map((member) => [member.team_id, member.division_id]));
  const gameTeamIds = [...new Set(leagueGames.flatMap((game) => [game.home_team_id, game.away_team_id]))];
  const allTeamIds = [...new Set([...memberTeamIds, ...gameTeamIds])];
  const teamNames = new Map(
    allTeamIds.length
      ? check<{ id: string; name: string }>(await db.from('teams').select('id, name').in('id', allTeamIds), 'teams').map(
          (team) => [team.id, team.name],
        )
      : [],
  );

  if (leagueGames.length === 0) {
    return { memberTeamIds, divisionOf, teamNames, players: [], optOut, games: [], mergeMap };
  }

  const leagueGameIds = leagueGames.map((game) => game.id);
  const rowIds = leagueGames.flatMap((game) => [game.home_game_id, game.away_game_id]).filter((id): id is string => !!id);
  const homeRowIds = leagueGames.map((game) => game.home_game_id).filter((id): id is string => !!id);

  // The id lists grow with the season's games, so they go 200 ids per request.
  const [teamRows, reconciliationRows, manualRows, manualLineRows, rosterRows, membershipRows, allLineupRows] =
    await Promise.all([
      inChunks(rowIds, IN_CHUNK_SIZE, (ids) =>
        readAll<LeagueGameTeamRow>('games', (from, to) =>
          db
            .from('games')
            .select('id, team_id, status, result_source, home_score, away_score, location_type, neutral_home_team, opponent_team_id')
            .in('id', ids)
            .order('id')
            .range(from, to),
        ),
      ),
      inChunks(homeRowIds, IN_CHUNK_SIZE, (ids) =>
        readAll<{ home_game_id: string; conflicts: unknown; resolved_overrides: unknown }>('game_reconciliations', (from, to) =>
          db
            .from('game_reconciliations')
            .select('home_game_id, conflicts, resolved_overrides')
            .in('home_game_id', ids)
            .order('home_game_id')
            .range(from, to),
        ),
      ),
      inChunks(leagueGameIds, IN_CHUNK_SIZE, (ids) =>
        readAll<{
          league_game_id: string;
          kind: LeagueGameManualResult['kind'];
          home_runs: number | null;
          away_runs: number | null;
          forfeit_winner_team_id: string | null;
        }>('league_game_manual_results', (from, to) =>
          db
            .from('league_game_manual_results')
            .select('league_game_id, kind, home_runs, away_runs, forfeit_winner_team_id')
            .in('league_game_id', ids)
            .order('league_game_id')
            .range(from, to),
        ),
      ),
      inChunks(leagueGameIds, IN_CHUNK_SIZE, (ids) =>
        readAll<ManualLineRow>('league_game_manual_batting_lines', (from, to) =>
          db
            .from('league_game_manual_batting_lines')
            .select('league_game_id, team_id, player_id, ab, r, h, doubles, triples, hr, rbi, bb, so, hbp, sf, sb')
            .in('league_game_id', ids)
            .order('id')
            .range(from, to),
        ),
      ),
      readAll<PlayerRow>('players', (from, to) =>
        db
          .from('players')
          .select('id, team_id, first_name, last_name, updated_at')
          .in('team_id', gameTeamIds)
          .order('id')
          .range(from, to),
      ),
      readAll<{ player_id: string; team_id: string }>('player_team_memberships', (from, to) =>
        db
          .from('player_team_memberships')
          .select('player_id, team_id')
          .in('team_id', gameTeamIds)
          .order('id')
          .range(from, to),
      ),
      // One read serves both the side maps (who is on each team) and each book's lineup context.
      inChunks(rowIds, IN_CHUNK_SIZE, (ids) =>
        readAll<LineupRow>('game_lineups', (from, to) =>
          db
            .from('game_lineups')
            .select('game_id, player_id, batting_order, is_guest, count_toward_stats')
            .in('game_id', ids)
            .order('id')
            .range(from, to),
        ),
      ),
    ]);

  const rowById = new Map(teamRows.map((row) => [row.id, row]));
  const reconciliationByHomeRow = new Map(
    reconciliationRows.map((row) => [
      row.home_game_id,
      {
        conflicts: Array.isArray(row.conflicts) ? (row.conflicts as ScoreConflict[]) : [],
        overrides: Array.isArray(row.resolved_overrides) ? (row.resolved_overrides as ReconciliationOverride[]) : [],
      },
    ]),
  );
  const manualByGame = new Map(
    manualRows.map((row) => [
      row.league_game_id,
      {
        kind: row.kind,
        homeRuns: row.home_runs,
        awayRuns: row.away_runs,
        forfeitWinnerTeamId: row.forfeit_winner_team_id,
      },
    ]),
  );
  const manualLinesByGame = groupBy(manualLineRows, (row) => row.league_game_id);
  const lineupRows = allLineupRows.filter((row): row is LineupRow & { player_id: string } => row.player_id !== null);

  const rosterPlayerIds = new Map<string, Set<string>>();
  for (const row of rosterRows) if (row.team_id) addTo(rosterPlayerIds, row.team_id, row.id);
  for (const row of membershipRows) addTo(rosterPlayerIds, row.team_id, row.player_id);

  const recordIds = [...new Set(teamRows.map((row) => row.opponent_team_id).filter((id): id is string => !!id))];
  const recordRows = recordIds.length
    ? await readAll<RosterRecordRow>('opponent_players', (from, to) =>
        db
          .from('opponent_players')
          .select('id, opponent_team_id, linked_player_id, placeholder_game_id, is_fill_in')
          .in('opponent_team_id', recordIds)
          .order('id')
          .range(from, to),
      )
    : [];

  // Events and lineups only matter for a finished book: an unfinished one never counts.
  const finishedRows = teamRows.filter((row) => isFinishedBook(row));
  const finishedRowIds = finishedRows.map((row) => row.id);
  const rawEvents = await inChunks(finishedRowIds, IN_CHUNK_SIZE, (ids) =>
    fetchAllEventsForGames(db, ids, SNAPSHOT_EVENT_TYPES),
  );
  const rawEventsByRow = groupBy(rawEvents, (event) => String(event.game_id));
  const lineupByRow = lineupContextsFromRows(finishedRows, allLineupRows);

  const bookFor = (rowId: string | null): LeagueGameBook | null => {
    const row = rowId ? rowById.get(rowId) : undefined;
    if (!row) return null;
    const raw = rawEventsByRow.get(row.id) ?? [];
    return {
      row,
      finished: isFinishedBook(row),
      eventCount: raw.length,
      events: filterResetAndReverted(raw),
      imported: isImportedBook(raw),
      lineup: lineupByRow.get(row.id),
    };
  };

  const games = leagueGames.map((game): ScheduledLeagueGame => ({
    id: game.id,
    homeTeamId: game.home_team_id,
    awayTeamId: game.away_team_id,
    scheduledAt: game.scheduled_at,
    home: bookFor(game.home_game_id),
    away: bookFor(game.away_game_id),
    reconciliation: game.home_game_id ? reconciliationByHomeRow.get(game.home_game_id) ?? null : null,
    manual: manualByGame.get(game.id) ?? null,
    manualLines: (manualLinesByGame.get(game.id) ?? []).map(toManualLine),
    sideMaps: buildLeagueGameSideMaps({
      leagueGameId: game.id,
      homeTeamId: game.home_team_id,
      awayTeamId: game.away_team_id,
      homeGameId: game.home_game_id,
      awayGameId: game.away_game_id,
      games: teamRows.filter((row) => row.id === game.home_game_id || row.id === game.away_game_id),
      rosterPlayerIds,
      lineupRows: lineupRows.filter((row) => row.game_id === game.home_game_id || row.game_id === game.away_game_id),
      recordRows,
    }),
  }));

  const players = await loadPlayerNames(
    rosterRows,
    [
      ...membershipRows.map((row) => row.player_id),
      ...lineupRows.map((row) => row.player_id),
      ...recordRows.map((row) => row.linked_player_id).filter((id): id is string => !!id),
      ...manualLineRows.map((row) => row.player_id),
      ...mergeTargets(mergeMap),
    ],
    (ids) =>
      readAll<PlayerRow>('players by id', (from, to) =>
        db.from('players').select('id, team_id, first_name, last_name, updated_at').in('id', ids).order('id').range(from, to),
      ),
    nameReads,
  );

  return { memberTeamIds, divisionOf, teamNames, players, optOut, games, mergeMap };
}

/** Names for the teams' current players plus anyone else who can be credited (past members, guests, linked players). */
async function loadPlayerNames(
  rosterRows: PlayerRow[],
  otherPlayerIds: string[],
  readById: (ids: string[]) => Promise<PlayerRow[]>,
  nameReads: PlayerNameReads | undefined,
): Promise<{ id: string; firstName: string; lastName: string }[]> {
  const named = new Map(rosterRows.map((row) => [row.id, row]));
  const missing = [...new Set(otherPlayerIds)].filter((id) => !named.has(id));
  if (missing.length) {
    for (const row of await readById(missing)) named.set(row.id, row);
  }
  recordPlayerNameReads(nameReads, [...named.values()]);
  return [...named.values()].map((row) => ({ id: row.id, firstName: row.first_name, lastName: row.last_name }));
}
