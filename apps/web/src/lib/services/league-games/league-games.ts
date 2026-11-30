import type { SupabaseClient } from '@supabase/supabase-js';
import type { Json } from '@baseball/database';
import {
  createLeagueGameInputSchema,
  leagueGameIdInputSchema,
  listLeagueGamesInputSchema,
  SEASON_TERMS,
  updateLeagueGameInputSchema,
  utcToZonedDateTime,
  zonedDateTimeToUtc,
  type ReconciliationOverride,
  type ScoreConflict,
} from '@baseball/shared';
import { countUnsettledConflicts } from '@/lib/dual-scorekeeper/unsettled';
import { refreshLeagueGame } from '@/lib/league-games/refresh';
import { IN_CHUNK_SIZE, inChunks } from '../chunked-in';
import { authorizeLeagueStaff } from '../league-admin/authorize';
import { loadUsableField, type PlayingField } from '../playing-fields/playing-fields';
import { invalidInput, serviceError, serviceOk, type ServiceResult } from '../result';
import { ensureTeamSeason } from './ensure-team-season';

/**
 * A league's scheduled games. A league game is one matchup between two of the
 * league's teams: a `league_games` row plus one team-owned `games` row per
 * team (each pointing at the other team's league roster record), so both
 * teams score and see it. A game may be on one of the league's playing
 * fields, whose zone, name and address it takes; otherwise its venue is typed.
 * Every league game is created by the `create_league_games` database function,
 * in one transaction. League admins create, edit and cancel; any league staff
 * list. Shared by the web actions and the mobile `/api/m/v1` routes.
 */

const ADMIN_ONLY = 'Only league admins can change league games.';
const TEAM_DOUBLE_BOOKED = 'One of these teams already has a game at that time.';
const FIELD_NOT_FOUND = 'Field not found.';
/** `league_games.duration_minutes` default. */
const DEFAULT_DURATION_MINUTES = 120;
/** Rows asked for per request; the server may cap lower, so paging goes by rows received. */
const SEASON_PAGE = 1000;

export interface LeagueGameListItem {
  id: string;
  season: string;
  scheduledAt: string;
  timeZone: string | null;
  venueName: string | null;
  fieldId: string | null;
  durationMinutes: number;
  status: string;
  home: { teamId: string; name: string; gameId: string | null };
  away: { teamId: string; name: string; gameId: string | null };
  homeRuns: number | null;
  awayRuns: number | null;
  hasManualResult: boolean;
  needsSettling: boolean;
}

function failed<T>(
  action: string,
  context: string,
  actorUserId: string,
  error: unknown,
): ServiceResult<T> {
  console.error(`[league-games] ${action} failed ${context} actor=${actorUserId}:`, error);
  return serviceError('failed', 'Something went wrong. Please try again.');
}

function fieldBooked<T>(fieldName: string | null): ServiceResult<T> {
  return serviceError('conflict', `${fieldName ?? 'That field'} already has a game at that time.`);
}

/**
 * The answer for a write the database refused for a known reason: the field
 * booked (23P01, the exclusion constraint), a team booked, or a field the
 * league cannot use. Null for any other error.
 */
function refusedWrite<T>(error: unknown, fieldName: string | null): ServiceResult<T> | null {
  const { code, hint } = (error ?? {}) as { code?: string; hint?: string };
  if (code === '23P01') return fieldBooked(fieldName);
  if (hint === 'team_double_booked') return serviceError('conflict', TEAM_DOUBLE_BOOKED);
  if (hint === 'field_not_usable_by_league') return serviceError('not_found', FIELD_NOT_FOUND);
  return null;
}

/** The venue columns a team `games` row carries: the field's, or a typed name and nothing else. */
function venueColumns(field: PlayingField | null, typedVenue: string | null) {
  return {
    venue_name: field ? field.displayName : typedVenue,
    address: field?.address ?? null,
    latitude: field?.latitude ?? null,
    longitude: field?.longitude ?? null,
    place_id: field?.placeId ?? null,
  };
}

// ── Create ───────────────────────────────────────────────────────────────────

export interface LeagueGameToCreate {
  homeTeamId: string;
  awayTeamId: string;
  /** First pitch, UTC ISO. */
  scheduledAt: string;
  durationMinutes: number;
  field: PlayingField | null;
  /** A typed venue, used only without a field. */
  venueName?: string;
  /** The field's zone when there is a field. */
  timeZone: string;
}

/** "Hawks is no longer an active team in the league." (or "Hawks and Bears are …"). */
async function departedTeamsMessage(db: SupabaseClient, teamIds: string[]): Promise<string> {
  const { data, error } = await db.from('teams').select('id, name').in('id', teamIds);
  if (error) throw error;
  const nameOf = new Map(
    (data ?? []).map((team: { id: string; name: string }) => [team.id, team.name]),
  );
  const names = teamIds.map((teamId) => nameOf.get(teamId) ?? 'A team');
  if (names.length === 1) return `${names[0]} is no longer an active team in the league.`;
  const listed = `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  return `${listed} are no longer active teams in the league.`;
}

/**
 * The `create_league_games` elements for these games of one league season.
 * Checks once per team that it is an active member with a league roster
 * record, and makes sure each team has the season (dated from its earliest
 * game). Throws on a database error.
 */
export async function buildLeagueGameRows(
  db: SupabaseClient,
  leagueId: string,
  season: string,
  games: LeagueGameToCreate[],
): Promise<ServiceResult<Json[]>> {
  const teamIds = [...new Set(games.flatMap((game) => [game.homeTeamId, game.awayTeamId]))];
  if (teamIds.length === 0) return serviceOk([]);

  const { data: members, error: membersError } = await db
    .from('league_members')
    .select('team_id')
    .eq('league_id', leagueId)
    .eq('is_active', true)
    .in('team_id', teamIds);
  if (membersError) throw membersError;
  const memberTeamIds = new Set((members ?? []).map((row: { team_id: string }) => row.team_id));
  const departed = teamIds.filter((teamId) => !memberTeamIds.has(teamId));
  if (departed.length > 0) {
    return serviceError('invalid', await departedTeamsMessage(db, departed));
  }

  const { data: records, error: recordsError } = await db
    .from('opponent_teams')
    .select('id, linked_team_id')
    .eq('league_id', leagueId)
    .in('linked_team_id', teamIds);
  if (recordsError) throw recordsError;
  const rosterRecord = new Map<string, string>(
    (records ?? []).map((row: { id: string; linked_team_id: string }) => [
      row.linked_team_id,
      row.id,
    ]),
  );
  const missing = teamIds.filter((teamId) => !rosterRecord.has(teamId));
  if (missing.length > 0) {
    console.error(
      `[league-games] league roster record missing league=${leagueId} teams=${missing.join(',')}`,
    );
    return serviceError('failed', 'Something went wrong. Please try again.');
  }

  const firstDay = new Map<string, string>();
  for (const game of games) {
    const day = utcToZonedDateTime(game.scheduledAt, game.timeZone).date;
    for (const teamId of [game.homeTeamId, game.awayTeamId]) {
      const known = firstDay.get(teamId);
      if (!known || day < known) firstDay.set(teamId, day);
    }
  }
  const seasonIds = new Map<string, string>(
    await Promise.all(
      teamIds.map(
        async (teamId) =>
          [teamId, await ensureTeamSeason(db, teamId, season, firstDay.get(teamId)!)] as const,
      ),
    ),
  );

  return serviceOk(
    games.map(
      (game): Json => ({
        home_team_id: game.homeTeamId,
        away_team_id: game.awayTeamId,
        scheduled_at: game.scheduledAt,
        time_zone: game.timeZone,
        duration_minutes: game.durationMinutes,
        field_id: game.field?.id ?? null,
        ...venueColumns(game.field, game.venueName ?? null),
        home_season_id: seasonIds.get(game.homeTeamId)!,
        away_season_id: seasonIds.get(game.awayTeamId)!,
        home_opponent_team_id: rosterRecord.get(game.awayTeamId)!,
        away_opponent_team_id: rosterRecord.get(game.homeTeamId)!,
      }),
    ),
  );
}

interface CreatedLeagueGame {
  league_game_id: string;
  home_game_id: string;
  away_game_id: string;
}

export async function createLeagueGame(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<{ leagueGameId: string; homeGameId: string; awayGameId: string }>> {
  const parsed = createLeagueGameInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const input = parsed.data;
  const { leagueId, homeTeamId, awayTeamId } = input;
  const context = `league=${leagueId} home=${homeTeamId} away=${awayTeamId}`;

  const access = await authorizeLeagueStaff(db, actorUserId, leagueId, {
    requireAdmin: true,
    forbiddenMessage: ADMIN_ONLY,
  });
  if (!access.ok) return access;

  let field: PlayingField | null = null;
  try {
    if (input.fieldId) {
      field = await loadUsableField(db, leagueId, input.fieldId);
      if (!field) return serviceError('not_found', FIELD_NOT_FOUND);
    }
    // The schema asks for a zone whenever there is no field.
    const timeZone = field?.timeZone ?? input.timeZone;
    if (!timeZone) return serviceError('invalid', 'A time zone is required without a field.');

    let scheduledAt: string;
    try {
      scheduledAt = zonedDateTimeToUtc(input.date, input.time, timeZone);
    } catch {
      return serviceError('invalid', 'That date and time is not valid.');
    }

    let season = input.season;
    if (!season) {
      const { data: league, error: leagueError } = await db
        .from('leagues')
        .select('current_season')
        .eq('id', leagueId)
        .maybeSingle();
      if (leagueError) throw leagueError;
      season = (league?.current_season as string | null | undefined)?.trim();
      if (!season) return serviceError('invalid', "Set the league's current season first.");
    }

    const rows = await buildLeagueGameRows(db, leagueId, season, [
      {
        homeTeamId,
        awayTeamId,
        scheduledAt,
        durationMinutes: input.durationMinutes ?? DEFAULT_DURATION_MINUTES,
        field,
        venueName: input.venueName,
        timeZone,
      },
    ]);
    if (!rows.ok) return rows;

    const { data, error } = await db.rpc('create_league_games', {
      p_league_id: leagueId,
      p_season: season,
      p_actor: actorUserId,
      p_games: rows.data,
    });
    if (error) {
      const refused = refusedWrite<never>(error, field?.displayName ?? null);
      if (refused) return refused;
      throw error;
    }
    const createdGame = (data as CreatedLeagueGame[] | null)?.[0];
    if (!createdGame) throw new Error('create_league_games returned no row');
    return serviceOk({
      leagueGameId: createdGame.league_game_id,
      homeGameId: createdGame.home_game_id,
      awayGameId: createdGame.away_game_id,
    });
  } catch (error) {
    return failed('createLeagueGame', context, actorUserId, error);
  }
}

// ── Edit and cancel ──────────────────────────────────────────────────────────

interface LeagueGameRow {
  id: string;
  league_id: string;
  status: string;
  scheduled_at: string;
  time_zone: string | null;
  duration_minutes: number;
  field_id: string | null;
  venue_name: string | null;
  home_team_id: string;
  away_team_id: string;
  home_game_id: string | null;
  away_game_id: string | null;
}

async function loadAdminLeagueGame(
  db: SupabaseClient,
  actorUserId: string,
  leagueGameId: string,
): Promise<ServiceResult<LeagueGameRow>> {
  const { data, error } = await db
    .from('league_games')
    .select(
      'id, league_id, status, scheduled_at, time_zone, duration_minutes, field_id, venue_name, home_team_id, away_team_id, home_game_id, away_game_id',
    )
    .eq('id', leagueGameId)
    .maybeSingle();
  if (error) return failed('loadLeagueGame', `league_game=${leagueGameId}`, actorUserId, error);
  if (!data) return serviceError('not_found', 'Game not found.');
  const row = data as LeagueGameRow;
  const access = await authorizeLeagueStaff(db, actorUserId, row.league_id, {
    requireAdmin: true,
    forbiddenMessage: ADMIN_ONLY,
  });
  if (!access.ok) return access;
  return serviceOk(row);
}

function teamGameIds(row: LeagueGameRow): string[] {
  return [row.home_game_id, row.away_game_id].filter((id): id is string => id !== null);
}

interface TeamGameTime {
  id: string;
  scheduled_at: string;
  ends_at: string;
}

/** True when either team has another non-cancelled league game overlapping `[start, end)`. */
async function teamsDoubleBooked(
  db: SupabaseClient,
  row: LeagueGameRow,
  start: number,
  end: number,
): Promise<boolean> {
  const teams = `${row.home_team_id},${row.away_team_id}`;
  const { data, error } = await db
    .from('league_games')
    .select('id, scheduled_at, ends_at')
    .or(`home_team_id.in.(${teams}),away_team_id.in.(${teams})`)
    .neq('status', 'cancelled')
    .lt('scheduled_at', new Date(end).toISOString())
    .gt('ends_at', new Date(start).toISOString());
  if (error) throw error;
  return ((data ?? []) as TeamGameTime[]).some(
    (other) =>
      other.id !== row.id &&
      Date.parse(other.scheduled_at) < end &&
      start < Date.parse(other.ends_at),
  );
}

/**
 * Puts the columns `changes` wrote back to `row`'s values after the team games
 * could not follow, so the same edit retried redoes all three rows. Best
 * effort and not atomic (separate requests): a failed restore is logged, and
 * a slot taken meanwhile can refuse it.
 */
async function restoreLeagueGame(
  db: SupabaseClient,
  row: LeagueGameRow,
  changes: Record<string, unknown>,
  context: string,
  actorUserId: string,
): Promise<void> {
  const previous = Object.fromEntries(
    Object.keys(changes).map((column) => [column, row[column as keyof LeagueGameRow]]),
  );
  const logFailure = (error: unknown) =>
    console.error(
      `[league-games] updateLeagueGame restore failed ${context} actor=${actorUserId}:`,
      error,
    );
  try {
    const { error } = await db.from('league_games').update(previous).eq('id', row.id);
    if (error) logFailure(error);
  } catch (error) {
    logFailure(error);
  }
}

export async function updateLeagueGame(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<{ leagueGameId: string }>> {
  const parsed = updateLeagueGameInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const input = parsed.data;
  if (input.fieldId && typeof input.venueName === 'string') {
    return serviceError('invalid', 'Pick a field or type a venue, not both.');
  }

  const loaded = await loadAdminLeagueGame(db, actorUserId, input.leagueGameId);
  if (!loaded.ok) return loaded;
  const row = loaded.data;
  if (row.status === 'completed')
    return serviceError('conflict', 'A completed game cannot be edited.');
  if (row.status === 'cancelled')
    return serviceError('conflict', 'A cancelled game cannot be edited.');
  const context = `league_game=${row.id}`;

  try {
    // A new field brings its own zone; a typed venue or a cleared field leaves the game off any field.
    let newField: PlayingField | null = null;
    if (input.fieldId) {
      newField = await loadUsableField(db, row.league_id, input.fieldId);
      if (!newField) return serviceError('not_found', FIELD_NOT_FOUND);
    }
    const venueChanged = input.fieldId !== undefined || input.venueName !== undefined;
    const staysOnField = !venueChanged && row.field_id !== null;

    const currentZone = row.time_zone ?? 'UTC';
    const zone = newField
      ? newField.timeZone
      : staysOnField
        ? currentZone
        : (input.timeZone ?? currentZone);
    const timeChanged =
      input.date !== undefined ||
      input.time !== undefined ||
      zone !== currentZone ||
      (input.timeZone !== undefined && !staysOnField);

    const leagueChanges: Record<string, unknown> = {};
    const gameChanges: Record<string, unknown> = {};
    let scheduledAt = row.scheduled_at;
    if (timeChanged) {
      // The local clock time stays unless a new one is given, whatever the zone.
      const current = utcToZonedDateTime(row.scheduled_at, currentZone);
      try {
        scheduledAt = zonedDateTimeToUtc(
          input.date ?? current.date,
          input.time ?? current.time,
          zone,
        );
      } catch {
        return serviceError('invalid', 'That date and time is not valid.');
      }
      Object.assign(leagueChanges, { scheduled_at: scheduledAt, time_zone: zone });
      Object.assign(gameChanges, { scheduled_at: scheduledAt, time_zone: zone });
    }
    if (input.durationMinutes !== undefined) leagueChanges.duration_minutes = input.durationMinutes;

    if (newField || (row.field_id !== null && venueChanged)) {
      // Onto a field, or off one: the field's venue columns, or the typed name and nothing else.
      const venue = venueColumns(newField, input.venueName ?? null);
      Object.assign(leagueChanges, {
        field_id: newField?.id ?? null,
        venue_name: venue.venue_name,
      });
      Object.assign(gameChanges, venue);
    } else if (input.venueName !== undefined) {
      // A game that never had a field: only an explicit venue (or null) changes its name, and
      // its address columns are already empty. `fieldId: null` alone keeps the typed venue.
      leagueChanges.venue_name = input.venueName;
      gameChanges.venue_name = input.venueName;
    }
    if (Object.keys(leagueChanges).length === 0) return serviceOk({ leagueGameId: row.id });

    const movesInTime = timeChanged || input.durationMinutes !== undefined;
    const start = Date.parse(scheduledAt);
    const end = start + (input.durationMinutes ?? row.duration_minutes) * 60_000;
    if (movesInTime && (await teamsDoubleBooked(db, row, start, end))) {
      return serviceError('conflict', TEAM_DOUBLE_BOOKED);
    }

    const { error: leagueGameError } = await db
      .from('league_games')
      .update(leagueChanges)
      .eq('id', row.id);
    if (leagueGameError) {
      const fieldName = newField?.displayName ?? (staysOnField ? row.venue_name : null);
      const refused = refusedWrite<{ leagueGameId: string }>(leagueGameError, fieldName);
      if (refused) return refused;
      throw leagueGameError;
    }
    // Checked again once the write is in: nothing locks the teams between the check and the
    // write, so two edits racing each other each see the other here and back out (at worst
    // both are refused). Not a lock; a database-side check would close it fully.
    if (movesInTime && (await teamsDoubleBooked(db, row, start, end))) {
      await restoreLeagueGame(db, row, leagueChanges, context, actorUserId);
      return serviceError('conflict', TEAM_DOUBLE_BOOKED);
    }

    const gameIds = teamGameIds(row);
    if (gameIds.length > 0 && Object.keys(gameChanges).length > 0) {
      const { error: gamesError } = await db.from('games').update(gameChanges).in('id', gameIds);
      if (gamesError) {
        await restoreLeagueGame(db, row, leagueChanges, context, actorUserId);
        return failed('updateLeagueGame games', context, actorUserId, gamesError);
      }
    }
    return serviceOk({ leagueGameId: row.id });
  } catch (error) {
    return failed('updateLeagueGame', context, actorUserId, error);
  }
}

export async function cancelLeagueGame(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<{ leagueGameId: string }>> {
  const parsed = leagueGameIdInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);

  const loaded = await loadAdminLeagueGame(db, actorUserId, parsed.data.leagueGameId);
  if (!loaded.ok) return loaded;
  const row = loaded.data;

  const { error: leagueGameError } = await db
    .from('league_games')
    .update({ status: 'cancelled' })
    .eq('id', row.id);
  if (leagueGameError)
    return failed('cancelLeagueGame', `league_game=${row.id}`, actorUserId, leagueGameError);

  const gameIds = teamGameIds(row);
  if (gameIds.length > 0) {
    const { error: gamesError } = await db
      .from('games')
      .update({ status: 'cancelled' })
      .in('id', gameIds);
    if (gamesError)
      return failed('cancelLeagueGame games', `league_game=${row.id}`, actorUserId, gamesError);
  }
  // A completed game counted in the league; rebuild the snapshot without it.
  if (row.status === 'completed') await refreshLeagueGame(db, row.id, actorUserId);
  return serviceOk({ leagueGameId: row.id });
}

// ── List ─────────────────────────────────────────────────────────────────────

interface ListedLeagueGame {
  id: string;
  season: string;
  scheduled_at: string;
  time_zone: string | null;
  venue_name: string | null;
  field_id: string | null;
  duration_minutes: number;
  status: string;
  home_team_id: string;
  away_team_id: string;
  home_game_id: string | null;
  away_game_id: string | null;
  home_runs: number | null;
  away_runs: number | null;
}

interface ReconciliationRow {
  home_game_id: string;
  conflicts: ScoreConflict[] | null;
  resolved_overrides: ReconciliationOverride[] | null;
  resolved_at: string | null;
}

export async function listLeagueGames(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<{ games: LeagueGameListItem[] }>> {
  const parsed = listLeagueGamesInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { leagueId, season } = parsed.data;

  const access = await authorizeLeagueStaff(db, actorUserId, leagueId, { requireAdmin: false });
  if (!access.ok) return access;

  try {
    let query = db
      .from('league_games')
      .select(
        'id, season, scheduled_at, time_zone, venue_name, field_id, duration_minutes, status, home_team_id, away_team_id, home_game_id, away_game_id, home_runs, away_runs',
      )
      .eq('league_id', leagueId);
    if (season) query = query.eq('season', season);
    const { data, error } = await query.order('scheduled_at', { ascending: true });
    if (error) throw error;
    const rows = (data ?? []) as ListedLeagueGame[];
    if (rows.length === 0) return serviceOk({ games: [] });

    const teamIds = [...new Set(rows.flatMap((row) => [row.home_team_id, row.away_team_id]))];
    const leagueGameIds = rows.map((row) => row.id);
    const homeGameIds = rows
      .map((row) => row.home_game_id)
      .filter((id): id is string => id !== null);

    // A published season has hundreds of games, so the id lists go 200 at a time.
    const [teams, reconciliations, manualResults] = await Promise.all([
      db.from('teams').select('id, name').in('id', teamIds),
      inChunks(homeGameIds, IN_CHUNK_SIZE, async (chunk) => {
        const { data: chunkRows, error: chunkError } = await db
          .from('game_reconciliations')
          .select('home_game_id, conflicts, resolved_overrides, resolved_at')
          .in('home_game_id', chunk);
        if (chunkError) throw chunkError;
        return (chunkRows ?? []) as ReconciliationRow[];
      }),
      inChunks(leagueGameIds, IN_CHUNK_SIZE, async (chunk) => {
        const { data: chunkRows, error: chunkError } = await db
          .from('league_game_manual_results')
          .select('league_game_id')
          .in('league_game_id', chunk);
        if (chunkError) throw chunkError;
        return (chunkRows ?? []) as { league_game_id: string }[];
      }),
    ]);
    if (teams.error) throw teams.error;

    const names = new Map<string, string>(
      (teams.data ?? []).map((t: { id: string; name: string }) => [t.id, t.name]),
    );
    // The same definition of "still to settle" as the game page and dashboard banners.
    const needsSettling = new Set<string>(
      reconciliations
        .filter(
          (r) => countUnsettledConflicts(r.conflicts, r.resolved_overrides, r.resolved_at) > 0,
        )
        .map((r) => r.home_game_id),
    );
    const manual = new Set<string>(manualResults.map((r) => r.league_game_id));

    // The runs of the result that counts, which refreshLeagueGame keeps on the league game.
    const games = rows.map((row): LeagueGameListItem => {
      const counted = row.status === 'completed';
      return {
        id: row.id,
        season: row.season,
        scheduledAt: row.scheduled_at,
        timeZone: row.time_zone,
        venueName: row.venue_name,
        fieldId: row.field_id,
        durationMinutes: row.duration_minutes,
        status: row.status,
        home: {
          teamId: row.home_team_id,
          name: names.get(row.home_team_id) ?? 'Unknown',
          gameId: row.home_game_id,
        },
        away: {
          teamId: row.away_team_id,
          name: names.get(row.away_team_id) ?? 'Unknown',
          gameId: row.away_game_id,
        },
        homeRuns: counted ? row.home_runs : null,
        awayRuns: counted ? row.away_runs : null,
        hasManualResult: manual.has(row.id),
        needsSettling: row.home_game_id ? needsSettling.has(row.home_game_id) : false,
      };
    });
    return serviceOk({ games });
  } catch (error) {
    return failed('listLeagueGames', `league=${leagueId}`, actorUserId, error);
  }
}

// ── Seasons ──────────────────────────────────────────────────────────────────

const SEASON_NAME = /^(\S+) (\d{4})$/;

/** Newest first: by year, then term (Fall after Summer after Spring); other names last, A–Z. */
function compareSeasons(a: string, b: string): number {
  const rank = (name: string): [number, number] | null => {
    const match = SEASON_NAME.exec(name);
    const term = match ? (SEASON_TERMS as readonly string[]).indexOf(match[1]) : -1;
    return match && term >= 0 ? [Number(match[2]), term] : null;
  };
  const [rankA, rankB] = [rank(a), rank(b)];
  if (rankA && rankB) return rankB[0] - rankA[0] || rankB[1] - rankA[1];
  if (rankA || rankB) return rankA ? -1 : 1;
  return a.localeCompare(b);
}

/** The seasons the league has games in, plus its current season, for the season filter. */
export async function listLeagueGameSeasons(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<{ seasons: string[]; currentSeason: string | null }>> {
  const parsed = listLeagueGamesInputSchema.pick({ leagueId: true }).strict().safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { leagueId } = parsed.data;

  const access = await authorizeLeagueStaff(db, actorUserId, leagueId, { requireAdmin: false });
  if (!access.ok) return access;

  try {
    const seasons = new Set<string>();
    for (let from = 0; ; ) {
      const { data, error } = await db
        .from('league_games')
        .select('season')
        .eq('league_id', leagueId)
        .order('id', { ascending: true })
        .range(from, from + SEASON_PAGE - 1);
      if (error) throw error;
      const page = (data ?? []) as { season: string }[];
      if (page.length === 0) break;
      for (const row of page) seasons.add(row.season);
      from += page.length;
    }

    const { data: league, error: leagueError } = await db
      .from('leagues')
      .select('current_season')
      .eq('id', leagueId)
      .maybeSingle();
    if (leagueError) throw leagueError;
    const currentSeason = (league?.current_season as string | null | undefined)?.trim() || null;
    if (currentSeason) seasons.add(currentSeason);

    return serviceOk({ seasons: [...seasons].sort(compareSeasons), currentSeason });
  } catch (error) {
    return failed('listLeagueGameSeasons', `league=${leagueId}`, actorUserId, error);
  }
}
