import type { Database } from '@baseball/database';
import 'server-only';
import { createClient } from '@/lib/supabase/stateless-client';
import { mergeWithThemeDefaults } from '@baseball/shared';
import { resolveVisibility } from './load';
import {
  buildHistoryStandings,
  groupPlayoffRounds,
  historySeasons,
  oneCopyPerGame,
  pickHistorySeason,
  sortGames,
  type HistoryGame,
  type HistorySeason,
  type ImportedHistoryGame,
  type HistorySide,
  type HistoryStandingRow,
} from './history';

export type LeagueHistoryData =
  | { notFound: true }
  | { blocked: true; league: { name: string } }
  | {
      league: { name: string; logoUrl: string | null };
      /** The league page's color scheme, so the page matches it. */
      colorScheme: ReturnType<typeof mergeWithThemeDefaults>['colorScheme'];
      seasons: HistorySeason[];
      /** Null when the league has no imported games. */
      season: HistorySeason | null;
      standings: HistoryStandingRow[];
      regularSeason: HistoryGame[];
      playoffs: { round: string; games: HistoryGame[] }[];
    };

type GameRow = Database['public']['Tables']['historical_games']['Row'];

const GAME_COLUMNS =
  'id, batch_id, imported_at, external_game_id, game_date, game_time, location, round, is_playoff, is_forfeit, outcome, ' +
  'home_team_id, home_opponent_team_id, home_source_label, home_runs, home_hits, home_errors, ' +
  'away_team_id, away_opponent_team_id, away_source_label, away_runs, away_hits, away_errors';

/** PostgREST returns at most this many rows per request; reads page past it. */
const PAGE_SIZE = 1000;
const LOAD_FAILURE = 'Failed to load league history. Please try again.';

/** Every row of a paged read, by `range` until a short page. */
async function readAll<T>(
  page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
  context: string,
): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await page(from, from + PAGE_SIZE - 1);
    if (error) {
      console.error(`[league-history] ${context}: ${error.message}`);
      throw new Error(LOAD_FAILURE);
    }
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE_SIZE) return rows;
  }
}

function sideOf(
  teamId: string | null,
  opponentTeamId: string | null,
  sourceLabel: string,
  runs: number | null,
  hits: number | null,
  errors: number | null,
  names: Map<string, string>,
): HistorySide {
  const key = teamId ?? opponentTeamId ?? sourceLabel;
  return { key, name: names.get(key) ?? sourceLabel, runs, hits, errors };
}

function toHistoryGame(row: GameRow, names: Map<string, string>): ImportedHistoryGame {
  return {
    id: row.id,
    batchId: row.batch_id,
    importedAt: row.imported_at,
    externalGameId: row.external_game_id,
    gameDate: row.game_date,
    // Postgres `time` reads as HH:MM:SS.
    gameTime: row.game_time ? row.game_time.slice(0, 5) : null,
    location: row.location,
    round: row.round,
    isPlayoff: row.is_playoff,
    isForfeit: row.is_forfeit,
    outcome: row.outcome as HistoryGame['outcome'],
    home: sideOf(
      row.home_team_id,
      row.home_opponent_team_id,
      row.home_source_label,
      row.home_runs,
      row.home_hits,
      row.home_errors,
      names,
    ),
    away: sideOf(
      row.away_team_id,
      row.away_opponent_team_id,
      row.away_source_label,
      row.away_runs,
      row.away_hits,
      row.away_errors,
      names,
    ),
  };
}

/**
 * A league's imported history for the public History page: its imported
 * seasons, and for the chosen one (`?season=`, else the newest) the
 * regular-season standings, results and playoffs. Same league lookup and
 * visibility rule as the league page; reads with the service role.
 */
export async function getLeagueHistoryData(
  slug: string,
  isAuthed: boolean,
  seasonParam?: string,
): Promise<LeagueHistoryData> {
  const db = createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);

  const { data: league, error: leagueErr } = await db
    .from('leagues')
    .select('id, name, logo_url, visibility, home_theme')
    .eq('slug', slug)
    .maybeSingle();
  if (leagueErr) {
    console.error(`[league-history] league lookup failed slug=${slug}: ${leagueErr.message}`);
    throw new Error('Failed to load league. Please try again.');
  }
  if (!league) return { notFound: true };
  if (resolveVisibility(league.visibility, isAuthed) === 'blocked') {
    return { blocked: true, league: { name: league.name } };
  }

  const seasonRows = await readAll(
    (from, to) =>
      db
        .from('historical_games')
        .select('season_year, season_label')
        .eq('league_id', league.id)
        .order('id')
        .range(from, to),
    `season read failed league=${league.id}`,
  );
  const seasons = historySeasons(seasonRows);
  const season = pickHistorySeason(seasons, seasonParam);
  const base = {
    league: { name: league.name, logoUrl: league.logo_url },
    colorScheme: mergeWithThemeDefaults(league.home_theme).colorScheme,
    seasons,
    season,
  };
  if (!season) return { ...base, standings: [], regularSeason: [], playoffs: [] };

  const isLabelled = season.key !== String(season.year);
  const rows = await readAll<GameRow>(
    (from, to) => {
      const query = db
        .from('historical_games')
        .select(GAME_COLUMNS)
        .eq('league_id', league.id)
        .eq('season_year', season.year);
      const bySeason = isLabelled ? query.eq('season_label', season.label) : query.is('season_label', null);
      return bySeason.order('id').range(from, to) as unknown as PromiseLike<{
        data: GameRow[] | null;
        error: { message: string } | null;
      }>;
    },
    `games read failed league=${league.id} season=${season.key}`,
  );

  const teamIds = new Set<string>();
  const opponentIds = new Set<string>();
  for (const row of rows) {
    for (const id of [row.home_team_id, row.away_team_id]) if (id) teamIds.add(id);
    for (const id of [row.home_opponent_team_id, row.away_opponent_team_id]) if (id) opponentIds.add(id);
  }
  const [teamsRes, opponentsRes] = await Promise.all([
    teamIds.size > 0
      ? db.from('teams').select('id, name').in('id', Array.from(teamIds))
      : Promise.resolve({ data: [], error: null }),
    opponentIds.size > 0
      ? db.from('opponent_teams').select('id, name').in('id', Array.from(opponentIds))
      : Promise.resolve({ data: [], error: null }),
  ]);
  const namesErr = teamsRes.error ?? opponentsRes.error;
  if (namesErr) {
    console.error(`[league-history] team names read failed league=${league.id}: ${namesErr.message}`);
    throw new Error(LOAD_FAILURE);
  }
  const names = new Map<string, string>(
    [...(teamsRes.data ?? []), ...(opponentsRes.data ?? [])].map((t) => [t.id, t.name]),
  );

  // Imports of a season can overlap: each game counts once, from the newest.
  const games = sortGames(oneCopyPerGame(rows.map((row) => toHistoryGame(row, names))));
  return {
    ...base,
    standings: buildHistoryStandings(games),
    regularSeason: games.filter((g) => !g.isPlayoff),
    playoffs: groupPlayoffRounds(games),
  };
}
