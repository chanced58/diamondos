import type { SupabaseClient } from '@supabase/supabase-js';
import { importedSeasonName, type BattingCounts, type FieldingCounts, type PitchingCounts } from '@baseball/shared';
import { statInningsFromSettings } from '@/lib/stats/stat-innings';
import { readAllPages } from '../scheduled/load-inputs';
import type { LeagueSeasonSnapshot } from '../write';
import {
  buildImportedSeasonSnapshot,
  type ImportedGame,
  type ImportedPlayerLine,
  type ImportedSubject,
  type ImportedTeamLine,
} from './build-imported';
import { combinedOptOut, loadActiveMerges, mergeMapForSeason, mergesChangedSince, mergeTargets } from '../player-merges';
import { playerNamesChangedSince, recordPlayerNameReads, type PlayerNameReads } from '../player-name-reads';

type Row = Record<string, unknown>;

/** Historical column → count field, per kind. */
const BATTING_COLUMNS: Record<string, keyof BattingCounts> = {
  bat_pa: 'pa', bat_ab: 'ab', bat_r: 'r', bat_h: 'h', bat_2b: '2b', bat_3b: '3b', bat_hr: 'hr', bat_rbi: 'rbi',
  bat_bb: 'bb', bat_so: 'so', bat_hbp: 'hbp', bat_sf: 'sf', bat_sh: 'sh', bat_sb: 'sb', bat_cs: 'cs',
};
const PITCHING_COLUMNS: Record<string, keyof PitchingCounts> = {
  pit_g: 'g', pit_gs: 'gs', pit_cg: 'cg', pit_w: 'w', pit_l: 'l', pit_sv: 'sv', pit_svo: 'svo',
  pit_ip_outs: 'ipOuts', pit_bf: 'bf', pit_pitches: 'pitches', pit_strikes: 'strikes', pit_balls: 'balls',
  pit_h: 'h', pit_r: 'r', pit_er: 'er', pit_hr: 'hr', pit_bb: 'bb', pit_ibb: 'ibb', pit_so: 'so',
  pit_hbp: 'hbp', pit_wp: 'wp',
};
const FIELDING_COLUMNS: Record<string, keyof FieldingCounts> = { fld_po: 'po', fld_a: 'a', fld_e: 'e' };

/** Ids per `.in()` read, keeping request URLs short. */
const ID_CHUNK = 200;

/** The counts of one kind, or null when the row has none of its columns. */
function countsOf<T>(row: Row, columns: Record<string, keyof T>): T | null {
  const counts: Partial<Record<keyof T, number>> = {};
  let any = false;
  for (const [column, field] of Object.entries(columns)) {
    const value = row[column];
    if (value === null || value === undefined) continue;
    counts[field] = Number(value);
    any = true;
  }
  return any ? (counts as T) : null;
}

/**
 * The game a per-game row is for: the source's game id, else its date and
 * opponent; null for a season line or a game row with neither.
 */
function gameKeyOf(row: Row): string | null {
  if (row.is_season_summary === true) return null;
  if (row.external_game_id) return `id:${row.external_game_id as string}`;
  if (row.game_date) return `date:${row.game_date as string}|${(row.opponent_label as string | null) ?? ''}`;
  return null;
}

function subjectOf(row: Row): ImportedSubject {
  return row.team_id ? { teamId: row.team_id as string } : { opponentTeamId: row.opponent_team_id as string };
}

/** One side of a game score: its app team, else its historical team; null when the side has neither. */
function gameSideOf(row: Row, side: 'home' | 'away'): ImportedSubject | null {
  const teamId = row[`${side}_team_id`] as string | null;
  if (teamId) return { teamId };
  const opponentTeamId = row[`${side}_opponent_team_id`] as string | null;
  return opponentTeamId ? { opponentTeamId } : null;
}

const GAME_COLUMNS =
  'batch_id, season_year, season_label, external_game_id, game_date, game_time, is_playoff, outcome, ' +
  'home_team_id, home_opponent_team_id, away_team_id, away_opponent_team_id, home_runs, away_runs';

/** A stored game score for the builder; null when a side isn't mapped to a team. */
function toImportedGame(row: Row, committedAt: string): ImportedGame | null {
  const home = gameSideOf(row, 'home');
  const away = gameSideOf(row, 'away');
  if (!home || !away) return null;
  const runs = (value: unknown) => (value === null || value === undefined ? null : Number(value));
  return {
    batchId: row.batch_id as string,
    committedAt,
    externalGameId: (row.external_game_id as string | null) ?? null,
    gameDate: (row.game_date as string | null) ?? null,
    gameTime: (row.game_time as string | null) ?? null,
    isPlayoff: row.is_playoff === true,
    outcome: row.outcome as ImportedGame['outcome'],
    home,
    away,
    homeRuns: runs(row.home_runs),
    awayRuns: runs(row.away_runs),
  };
}

function fail(what: string, leagueId: string, season: string, message: string): never {
  throw new Error(`imported snapshot ${what} failed (league=${leagueId} season=${season}): ${message}`);
}

interface CompletedBatch {
  id: string;
  committedAt: string;
  /** The season the batch was committed for (`importedSeasonName`); null when it has no rows to tell. */
  season: string | null;
}

/** A batch committed before its season was saved on it: read the season off one of its rows. */
export async function seasonFromRows(db: SupabaseClient, batchId: string, leagueId: string): Promise<string | null> {
  for (const table of ['historical_player_game_stats', 'historical_team_game_stats', 'historical_games']) {
    const { data, error } = await db.from(table).select('season_year, season_label').eq('batch_id', batchId).limit(1);
    if (error) fail(`${table} season read`, leagueId, '*', error.message);
    const row = ((data ?? []) as Row[])[0];
    if (row) return importedSeasonName(row.season_label as string | null, Number(row.season_year));
  }
  return null;
}

/**
 * Every completed import batch of the league with its season, paged past the
 * server's row cap. A commit records one season (`mapping.season`); older
 * batches are read off their rows.
 */
async function completedBatches(db: SupabaseClient, leagueId: string): Promise<CompletedBatch[]> {
  const rows = await readAllPages<Row>(
    (from, to) =>
      db.from('import_batches').select('id, committed_at, mapping').eq('league_id', leagueId).eq('status', 'completed').order('id').range(from, to),
    'import_batches',
    leagueId,
    '*',
  );
  const batches: CompletedBatch[] = [];
  for (const row of rows) {
    const saved = (row.mapping as { season?: { seasonYear?: unknown; seasonLabel?: unknown } } | null)?.season;
    const season =
      saved && typeof saved.seasonYear === 'number'
        ? importedSeasonName(typeof saved.seasonLabel === 'string' ? saved.seasonLabel : null, saved.seasonYear)
        : await seasonFromRows(db, row.id as string, leagueId);
    batches.push({ id: row.id as string, committedAt: (row.committed_at as string | null) ?? '', season });
  }
  return batches;
}

async function historyRows(
  db: SupabaseClient,
  table: 'historical_player_game_stats' | 'historical_team_game_stats' | 'historical_games',
  batchIds: string[],
  leagueId: string,
  season: string,
  columns = '*',
): Promise<Row[]> {
  if (batchIds.length === 0) return [];
  return readAllPages<Row>(
    (from, to) => db.from(table).select(columns).eq('league_id', leagueId).in('batch_id', batchIds).order('id').range(from, to),
    table,
    leagueId,
    season,
  );
}

async function readByIds(
  db: SupabaseClient,
  table: string,
  columns: string,
  column: string,
  ids: string[],
  leagueId: string,
  season: string,
  scopeToLeague = false,
): Promise<Row[]> {
  const rows: Row[] = [];
  for (let i = 0; i < ids.length; i += ID_CHUNK) {
    let query = db.from(table).select(columns).in(column, ids.slice(i, i + ID_CHUNK));
    if (scopeToLeague) query = query.eq('league_id', leagueId);
    const { data, error } = await query;
    if (error) fail(`${table} read`, leagueId, season, error.message);
    rows.push(...((data ?? []) as unknown as Row[]));
  }
  return rows;
}

/**
 * Rebuild one imported season of a league into the snapshot (`source =
 * 'import'`) from every completed import batch whose season has this name.
 * Throws with the league and season on any read or write error.
 */
export async function rebuildImportedSeasonSnapshot(db: SupabaseClient, leagueId: string, season: string): Promise<void> {
  // The write is refused when an import was committed or undone after this
  // read, and redone when a player combine changed or a player whose name it
  // read was renamed; read again and retry, and fail loudly rather than leave
  // old rows.
  for (let attempt = 0; attempt < MAX_REBUILD_PASSES; attempt++) {
    if (await rebuildImportedSeasonOnce(db, leagueId, season)) return;
  }
  fail('rebuild', leagueId, season, `the league's imports, player combines or player names kept changing over ${MAX_REBUILD_PASSES} passes`);
}

/** Passes before a rebuild gives up on imports changing under it (the caller reports it; the scheduled rebuild retries). */
const MAX_REBUILD_PASSES = 5;

/** The snapshot rows in the shape `replace_league_import_snapshot` reads. */
function replacementRows(snapshot: LeagueSeasonSnapshot) {
  return {
    p_players: snapshot.players.map((r) => ({
      scope: r.scope,
      player_id: r.player_id,
      team_id: r.team_id,
      opponent_team_id: r.opponent_team_id ?? null,
      team_name: r.team_name,
      first_name: r.first_name,
      last_name: r.last_name,
      public_opt_out: r.public_opt_out,
      stats: r.stats,
      plate_appearances: r.plate_appearances,
      innings_pitched_outs: r.innings_pitched_outs,
    })),
    p_standings: snapshot.standings.map((r) => ({
      team_id: r.team_id,
      opponent_team_id: r.opponent_team_id,
      division_id: r.division_id,
      team_name: r.team_name,
      wins: r.wins,
      losses: r.losses,
      ties: r.ties,
      runs_for: r.runs_for,
      runs_against: r.runs_against,
      win_pct: r.win_pct,
      streak: r.streak,
    })),
    p_team_stats: snapshot.teamStats.map((r) => ({
      team_id: r.team_id,
      opponent_team_id: r.opponent_team_id ?? null,
      team_name: r.team_name,
      stats: r.stats,
    })),
  };
}

/**
 * One rebuild of the season, written in one transaction that first checks
 * the league's completed imports are still the ones read here. False when
 * they changed (the caller reads again); throws on any other error.
 */
async function rebuildImportedSeasonOnce(db: SupabaseClient, leagueId: string, season: string): Promise<boolean> {
  const { data: league, error: leagueError } = await db
    .from('leagues')
    .select('scoring_settings')
    .eq('id', leagueId)
    .maybeSingle();
  if (leagueError) fail('league read', leagueId, season, leagueError.message);
  const statInnings = statInningsFromSettings((league as Row | null)?.scoring_settings);

  const allBatches = await completedBatches(db, leagueId);
  const seasonBatches = allBatches.filter((b) => b.season === season);
  const batches = new Map(seasonBatches.map((b) => [b.id, b.committedAt]));
  const batchIds = [...batches.keys()];
  const inSeason = (row: Row) => importedSeasonName(row.season_label as string | null, Number(row.season_year)) === season;
  const [playerRows, teamRows, gameRows] = await Promise.all([
    historyRows(db, 'historical_player_game_stats', batchIds, leagueId, season).then((rows) => rows.filter(inSeason)),
    historyRows(db, 'historical_team_game_stats', batchIds, leagueId, season).then((rows) => rows.filter(inSeason)),
    historyRows(db, 'historical_games', batchIds, leagueId, season, GAME_COLUMNS).then((rows) => rows.filter(inSeason)),
  ]);

  const players: ImportedPlayerLine[] = playerRows.map((row) => ({
    batchId: row.batch_id as string,
    committedAt: batches.get(row.batch_id as string) ?? '',
    playerId: (row.player_id as string | null) ?? null,
    subject: subjectOf(row),
    playerName: row.player_name as string,
    gameDate: (row.game_date as string | null) ?? null,
    gameKey: gameKeyOf(row),
    isSeasonSummary: row.is_season_summary === true,
    gamesPlayed: Number(row.games_played ?? 1),
    batting: countsOf<BattingCounts>(row, BATTING_COLUMNS),
    pitching: countsOf<PitchingCounts>(row, PITCHING_COLUMNS),
    fielding: countsOf<FieldingCounts>(row, FIELDING_COLUMNS),
  }));
  const teams: ImportedTeamLine[] = teamRows.map((row) => ({
    batchId: row.batch_id as string,
    committedAt: batches.get(row.batch_id as string) ?? '',
    subject: subjectOf(row),
    gameKey: gameKeyOf(row),
    isSeasonSummary: row.is_season_summary === true,
    wins: Number(row.wins ?? 0),
    losses: Number(row.losses ?? 0),
    ties: Number(row.ties ?? 0),
    runsFor: Number(row.runs_for ?? 0),
    runsAgainst: Number(row.runs_against ?? 0),
  }));

  const games = gameRows.flatMap((row) => toImportedGame(row, batches.get(row.batch_id as string) ?? '') ?? []);

  const subjects = [...players, ...teams].map((line) => line.subject).concat(games.flatMap((game) => [game.home, game.away]));
  const teamIds = [...new Set(subjects.flatMap((s) => ('teamId' in s ? [s.teamId] : [])))];
  const opponentIds = [...new Set(subjects.flatMap((s) => ('opponentTeamId' in s ? [s.opponentTeamId] : [])))];
  // The season's player combines credit a duplicate's lines to the kept
  // player, so the kept players' names and opt-outs are read too.
  const merges = await loadActiveMerges(db, leagueId);
  const mergeMap = mergeMapForSeason(merges, season);
  // Every record in a chain (A → B → C), so an opted-out middle record still hides C.
  const playerIds = [
    ...new Set([...players.flatMap((p) => (p.playerId ? [p.playerId] : [])), ...mergeMap.keys(), ...mergeTargets(mergeMap)]),
  ];

  const [teamNames, opponentNames, members, playerNames, optOuts] = await Promise.all([
    readByIds(db, 'teams', 'id, name', 'id', teamIds, leagueId, season),
    readByIds(db, 'opponent_teams', 'id, name', 'id', opponentIds, leagueId, season),
    db.from('league_members').select('team_id, opponent_team_id, division_id').eq('league_id', leagueId),
    readByIds(db, 'players', 'id, first_name, last_name, updated_at', 'id', playerIds, leagueId, season),
    // Only this season's players, in chunks: a league's whole registry can run
    // past the server's row cap, and a missed opt-out would publish a name.
    readByIds(db, 'league_players', 'player_id, public_opt_out', 'player_id', playerIds, leagueId, season, true),
  ]);
  if (members.error) fail('league_members read', leagueId, season, members.error.message);

  const divisionOf = new Map<string, string | null>();
  for (const m of (members.data ?? []) as Row[]) {
    const id = (m.team_id ?? m.opponent_team_id) as string | null;
    if (id) divisionOf.set(id, (m.division_id as string | null) ?? null);
  }
  const teamInfo = new Map<string, { name: string; divisionId: string | null }>();
  for (const t of [...teamNames, ...opponentNames]) {
    teamInfo.set(t.id as string, { name: t.name as string, divisionId: divisionOf.get(t.id as string) ?? null });
  }
  const optOut = combinedOptOut(new Map(optOuts.map((o) => [o.player_id as string, o.public_opt_out === true])), mergeMap);
  const nameReads: PlayerNameReads = new Map();
  recordPlayerNameReads(
    nameReads,
    playerNames.map((p) => ({ id: p.id as string, updated_at: (p.updated_at as string | null) ?? null })),
  );
  const playerInfo = new Map(
    playerNames.map((p) => [
      p.id as string,
      { firstName: p.first_name as string, lastName: p.last_name as string, optOut: optOut.get(p.id as string) ?? false },
    ]),
  );

  const snapshot = buildImportedSeasonSnapshot({ leagueId, season, statInnings, players, teams, games, teamInfo, playerInfo, mergeMap });
  const { error } = await db.rpc('replace_league_import_snapshot', {
    p_league_id: leagueId,
    p_season: season,
    p_expected_batch_ids: allBatches.map((b) => b.id),
    ...replacementRows(snapshot),
  });
  // A combine, an undo or a rename that landed after the read: this write still used the old ones.
  if (!error) {
    if (await mergesChangedSince(db, leagueId, merges)) return false;
    return !(await playerNamesChangedSince(db, nameReads, leagueId, season));
  }
  if ((error as { hint?: string }).hint === 'import_batches_changed') return false;
  fail('replace', leagueId, season, (error as { message: string }).message);
}

/**
 * The league's completed import batches of one season, by the season name the
 * league pages use (`importedSeasonName`), so labels such as "Summer" (2009)
 * and "Summer 2009" are the same season.
 */
export async function completedSeasonBatchIds(db: SupabaseClient, leagueId: string, season: string): Promise<string[]> {
  return (await completedBatches(db, leagueId)).filter((batch) => batch.season === season).map((batch) => batch.id);
}

/**
 * Every imported season to rebuild: the seasons the league's completed
 * imports cover, plus any that still have imported snapshot rows (an undone
 * season's), so its rebuild clears them.
 */
export async function listImportedSeasons(db: SupabaseClient, leagueId: string): Promise<string[]> {
  const batches = await completedBatches(db, leagueId);
  const { data: snapshotSeasons, error } = await db.rpc('league_snapshot_seasons', { p_league_id: leagueId });
  if (error) fail('league_snapshot_seasons read', leagueId, '*', error.message);
  const names = new Set<string>(
    ((snapshotSeasons ?? []) as Array<{ season: string; has_import: boolean }>).flatMap((row) => (row.has_import ? [row.season] : [])),
  );
  for (const batch of batches) if (batch.season) names.add(batch.season);
  return [...names];
}
