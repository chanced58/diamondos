import type { SupabaseClient } from '@supabase/supabase-js';
import {
  getLeagueDivisions,
  getLeaguePlayers,
  getLeagueTeamsAll,
  getPlayerTransfers,
  type LeaguePlayerRow,
} from '@baseball/database';
import {
  compareSeasonNames,
  createLeaguePlayerSchema,
  importedSeasonName,
  leagueAdminInputSchema,
  leagueAdminPlayerInputSchema,
  registerHistoricalLeaguePlayerSchema,
  updateHistoricalLeaguePlayerSchema,
  releasePlayerSchema,
  transferPlayerSchema,
  type HistoricalLeaguePlayer,
  type LeagueAdminPlayer,
  type LeagueAdminTeam,
  type LeaguePlayerCreatedResponse,
  type LeaguePlayerDetailResponse,
  type LeaguePlayersResponse,
  type ReleaseLeaguePlayerResponse,
  type TransferLeaguePlayerResponse,
} from '@baseball/shared';
import { reportError } from '@/lib/errors/report-error';
import { authorizeLeagueStaff } from './authorize';
import { readLeagueLines, rebuildSeasons, seasonsOf } from './league-season-rebuild';
import { invalidInput, serviceError, serviceOk, type ServiceResult } from '../result';

/**
 * League players (the web /league/admin/players pages), shared by their
 * actions and the mobile `/api/m/v1/league-admin/:leagueId/players` routes.
 * League staff read; league admins register, assign, trade and release
 * players through `fn_create_league_player`, `fn_transfer_player` and
 * `fn_release_player`, which keep `player_team_memberships`, `players.team_id`
 * and the `player_transfers` log in step. Those RPCs are service-role only and
 * trust `p_actor`, so the actor is always the authenticated user.
 */

const ADMIN_ONLY = 'Only league admins can manage league players.';
const UNIQUE_VIOLATION = '23505';

function failed<T>(action: string, leagueId: string, actorUserId: string, error: unknown): ServiceResult<T> {
  console.error(`[league-players] ${action} failed league=${leagueId} actor=${actorUserId}:`, error);
  return serviceError('failed', 'Something went wrong. Please try again.');
}

/** The RPCs' coded exceptions as service errors; anything else fails. */
function rpcFailure<T>(action: string, leagueId: string, actorUserId: string, error: { message?: string; code?: string }): ServiceResult<T> {
  const message = error.message ?? '';
  if (message.startsWith('IN_PROGRESS_GAME:')) {
    return serviceError('conflict', 'This player is in a game in progress. Finalize the game first.');
  }
  switch (message) {
    case 'FORBIDDEN':
      return serviceError('forbidden', ADMIN_ONLY);
    case 'NOT_IN_LEAGUE':
      return serviceError('not_found', 'That player isn’t registered in this league.');
    case 'TEAM_NOT_IN_LEAGUE':
      return serviceError('invalid', 'Pick an active team in this league.');
    case 'TO_TEAM_REQUIRED':
      return serviceError('invalid', 'Pick a team.');
    case 'NOT_ON_TEAM':
      return serviceError('conflict', 'That player is already a free agent.');
    case 'PLAYS_IN_OTHER_LEAGUE':
      return serviceError('conflict', 'This player plays in another league.');
    case 'ALREADY_IN_LEAGUE':
      return serviceError('conflict', 'That player is already in the league.');
    case 'ALREADY_ON_TEAM':
      return serviceError('conflict', 'That player is already on a team.');
    case 'NOT_IN_LEAGUE_HISTORY':
      return serviceError('not_found', 'That player isn’t in this league’s history.');
    case 'MERGED_INTO_PLAYER':
      return serviceError('conflict', 'That player was combined into another player in this league.');
    case 'REGISTERED_IN_OTHER_LEAGUE':
      return serviceError('conflict', 'That player is registered in another league.');
    case 'INVALID_NAME':
      return serviceError('invalid', 'Enter a first and last name.');
  }
  if (error.code === UNIQUE_VIOLATION) {
    return serviceError('conflict', 'That jersey number is already taken on the team. Pick another or leave it blank.');
  }
  return failed(action, leagueId, actorUserId, error);
}

function toPlayer(row: LeaguePlayerRow): LeagueAdminPlayer {
  return {
    playerId: row.player.id,
    firstName: row.player.first_name,
    lastName: row.player.last_name,
    jerseyNumber: row.player.jersey_number,
    primaryPosition: row.player.primary_position,
    teamId: row.player.team_id,
    teamName: row.player.team?.name ?? null,
  };
}

/** The league's active platform teams, which players can be assigned to (opponent teams can't). */
async function rosterTeams(db: SupabaseClient, leagueId: string): Promise<LeagueAdminTeam[]> {
  const members = await getLeagueTeamsAll(db, leagueId);
  return members
    .filter((member) => member.team_id && !member.opponent_team_id && member.is_active)
    .map((member) => ({ teamId: member.team_id as string, name: member.teams?.name ?? 'Unknown', divisionId: member.division_id }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function loadLeaguePlayers(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<LeaguePlayersResponse>> {
  const parsed = leagueAdminInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { leagueId } = parsed.data;

  const access = await authorizeLeagueStaff(db, actorUserId, leagueId, { requireAdmin: false });
  if (!access.ok) return access;

  try {
    const [players, teams, divisions] = await Promise.all([
      getLeaguePlayers(db, leagueId),
      rosterTeams(db, leagueId),
      getLeagueDivisions(db, leagueId),
    ]);
    return serviceOk({
      league: access.data.league,
      canEdit: access.data.isLeagueAdmin,
      players: players.map(toPlayer),
      teams,
      divisions: divisions.map((division) => ({ id: division.id, name: division.name })),
    });
  } catch (error) {
    return failed('loadLeaguePlayers', leagueId, actorUserId, error);
  }
}

export async function loadLeaguePlayer(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<LeaguePlayerDetailResponse>> {
  const parsed = leagueAdminPlayerInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { leagueId, playerId } = parsed.data;

  const access = await authorizeLeagueStaff(db, actorUserId, leagueId, { requireAdmin: false });
  if (!access.ok) return access;

  // Only a player registered in this league, never another league's.
  const { data: registration, error: registrationError } = await db
    .from('league_players')
    .select('player_id')
    .eq('league_id', leagueId)
    .eq('player_id', playerId)
    .maybeSingle();
  if (registrationError) return failed('loadLeaguePlayer', leagueId, actorUserId, registrationError);
  if (!registration) return serviceError('not_found', 'Player not found.');

  const { data: row, error: playerError } = await db
    .from('players')
    .select('id, first_name, last_name, jersey_number, date_of_birth, primary_position, bats, throws, graduation_year, team_id, team:teams(id, name)')
    .eq('id', playerId)
    .maybeSingle();
  if (playerError) return failed('loadLeaguePlayer', leagueId, actorUserId, playerError);
  if (!row) return serviceError('not_found', 'Player not found.');

  type PlayerRow = {
    id: string;
    first_name: string;
    last_name: string;
    jersey_number: number | null;
    date_of_birth: string | null;
    primary_position: string | null;
    bats: string | null;
    throws: string | null;
    graduation_year: number | null;
    team_id: string | null;
    team: { id: string; name: string } | { id: string; name: string }[] | null;
  };
  const player = row as unknown as PlayerRow;
  const team = Array.isArray(player.team) ? player.team[0] : player.team;

  try {
    const [transfers, teams] = await Promise.all([getPlayerTransfers(db, playerId), rosterTeams(db, leagueId)]);
    return serviceOk({
      canEdit: access.data.isLeagueAdmin,
      player: {
        playerId: player.id,
        firstName: player.first_name,
        lastName: player.last_name,
        jerseyNumber: player.jersey_number,
        primaryPosition: player.primary_position,
        teamId: player.team_id,
        teamName: team?.name ?? null,
        dateOfBirth: player.date_of_birth,
        bats: player.bats,
        throws: player.throws,
        graduationYear: player.graduation_year,
      },
      transfers: transfers.map((transfer) => ({
        id: transfer.id,
        type: transfer.transfer_type,
        fromTeamName: transfer.from_team?.name ?? null,
        toTeamName: transfer.to_team?.name ?? null,
        transferredAt: transfer.transferred_at,
        reason: transfer.reason,
      })),
      teams,
    });
  } catch (error) {
    return failed('loadLeaguePlayer', leagueId, actorUserId, error);
  }
}

/** Registers a new player in the league, as a free agent or on one of its teams. */
export async function createLeaguePlayer(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<LeaguePlayerCreatedResponse>> {
  const parsed = createLeaguePlayerSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const input = parsed.data;

  const access = await authorizeLeagueStaff(db, actorUserId, input.leagueId, { requireAdmin: true, forbiddenMessage: ADMIN_ONLY });
  if (!access.ok) return access;

  const { data, error } = await db.rpc('fn_create_league_player', {
    p_league_id: input.leagueId,
    p_first_name: input.firstName,
    p_last_name: input.lastName,
    p_date_of_birth: input.dateOfBirth ?? null,
    p_jersey_number: input.jerseyNumber ?? null,
    p_primary_position: input.primaryPosition ?? null,
    p_bats: input.bats ?? null,
    p_throws: input.throws ?? null,
    p_graduation_year: input.graduationYear ?? null,
    p_notes: input.notes ?? null,
    p_team_id: input.teamId ?? null,
    p_actor: actorUserId,
  });
  if (error) return rpcFailure('createLeaguePlayer', input.leagueId, actorUserId, error);
  return serviceOk({ playerId: (data as { id: string }).id });
}

/**
 * Assigns a free agent to a team or trades a player to another. When their
 * jersey number is taken there, nothing moves and the conflict comes back
 * for the admin to confirm with `acceptJerseyClear`, which clears it.
 */
export async function transferLeaguePlayer(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<TransferLeaguePlayerResponse>> {
  const parsed = transferPlayerSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const input = parsed.data;

  const access = await authorizeLeagueStaff(db, actorUserId, input.leagueId, { requireAdmin: true, forbiddenMessage: ADMIN_ONLY });
  if (!access.ok) return access;

  const { data, error } = await db.rpc('fn_transfer_player', {
    p_league_id: input.leagueId,
    p_player_id: input.playerId,
    p_to_team_id: input.toTeamId,
    p_effective_at: input.effectiveAt ?? null,
    p_reason: input.reason ?? null,
    p_season_id: input.seasonId ?? null,
    p_accept_jersey_clear: input.acceptJerseyClear,
    p_actor: actorUserId,
  });
  if (error) {
    const message = (error as { message?: string }).message ?? '';
    if (message.startsWith('JERSEY_CONFLICT:')) {
      const { data: player } = await db.from('players').select('jersey_number').eq('id', input.playerId).maybeSingle();
      return serviceOk({
        status: 'jersey_conflict',
        jerseyNumber: (player as { jersey_number: number | null } | null)?.jersey_number ?? null,
        conflictingPlayerName: message.replace(/^JERSEY_CONFLICT:\s*/, '') || 'another player',
      });
    }
    return rpcFailure('transferLeaguePlayer', input.leagueId, actorUserId, error);
  }
  return serviceOk({ status: 'moved', transferId: (data as { id: string }).id });
}

/** Moves a player off their team into the league's free-agent pool; their stats stay with the team. */
export async function releaseLeaguePlayer(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<ReleaseLeaguePlayerResponse>> {
  const parsed = releasePlayerSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const input = parsed.data;

  const access = await authorizeLeagueStaff(db, actorUserId, input.leagueId, { requireAdmin: true, forbiddenMessage: ADMIN_ONLY });
  if (!access.ok) return access;

  const { data, error } = await db.rpc('fn_release_player', {
    p_league_id: input.leagueId,
    p_player_id: input.playerId,
    p_effective_at: input.effectiveAt ?? null,
    p_reason: input.reason ?? null,
    p_actor: actorUserId,
  });
  if (error) return rpcFailure('releaseLeaguePlayer', input.leagueId, actorUserId, error);
  return serviceOk({ transferId: (data as { id: string }).id });
}

// ── Players from the league's imported history ───────────────────────────────

const PAGE_SIZE = 1000;
const ID_CHUNK = 200;

type ReadResult = PromiseLike<{ data: unknown; error: unknown }>;

/** Every row of a read ordered by a unique column, paged past the row cap; throws on a read error. */
async function readAllPages<T>(read: (from: number, to: number) => ReadResult): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await read(from, from + PAGE_SIZE - 1);
    if (error) throw error;
    const page = (Array.isArray(data) ? data : []) as T[];
    rows.push(...page);
    if (page.length < PAGE_SIZE) return rows;
  }
}

/** One read per chunk of ids; throws on a read error. */
async function readInChunks<T>(ids: string[], read: (chunk: string[]) => ReadResult): Promise<T[]> {
  const rows: T[] = [];
  for (let i = 0; i < ids.length; i += ID_CHUNK) {
    const { data, error } = await read(ids.slice(i, i + ID_CHUNK));
    if (error) throw error;
    rows.push(...((Array.isArray(data) ? data : []) as T[]));
  }
  return rows;
}

type ImportedLine = {
  player_id: string | null;
  season_year: number;
  season_label: string | null;
  game_date: string | null;
  team_id: string | null;
  opponent_team_id: string | null;
  source_team_label: string | null;
  jersey_number: number | null;
};

/**
 * Newest season first (`compareSeasonNames`, so Fall 2025 before Spring 2025),
 * then the latest game; a season line (no date) after its season's dated games.
 */
function newestFirst(a: ImportedLine, b: ImportedLine): number {
  const bySeason = compareSeasonNames(
    importedSeasonName(a.season_label, a.season_year),
    importedSeasonName(b.season_label, b.season_year),
  );
  if (bySeason !== 0) return bySeason;
  if (a.game_date === b.game_date) return 0;
  if (a.game_date === null) return 1;
  if (b.game_date === null) return -1;
  return b.game_date.localeCompare(a.game_date);
}

/** The name of the team a line was played for: the team's or historical team's current name, else the file's. */
function lineTeamName(line: ImportedLine, teamNames: Map<string, string>, opponentNames: Map<string, string>): string | null {
  const current = line.team_id ? teamNames.get(line.team_id) : line.opponent_team_id ? opponentNames.get(line.opponent_team_id) : undefined;
  return current ?? line.source_team_label ?? null;
}

/**
 * The players of the league's imported history who aren't in the league now:
 * a player on this league's `historical_player_game_stats`, not guest-only,
 * with no `league_players` row here, no active roster spot anywhere, and not
 * combined into another player for all seasons (**LeaguePlayerCombine**). Any
 * league staff member reads it; league admins add them with
 * `registerHistoricalLeaguePlayer`.
 */
export async function listHistoricalLeaguePlayers(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<HistoricalLeaguePlayer[]>> {
  const parsed = leagueAdminInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { leagueId } = parsed.data;

  const access = await authorizeLeagueStaff(db, actorUserId, leagueId, { requireAdmin: false });
  if (!access.ok) return access;

  try {
    const lines = await readAllPages<ImportedLine>((from, to) =>
      db
        .from('historical_player_game_stats')
        .select('player_id, season_year, season_label, game_date, team_id, opponent_team_id, source_team_label, jersey_number')
        .eq('league_id', leagueId)
        .not('player_id', 'is', null)
        .order('id')
        .range(from, to),
    );
    const linesByPlayer = new Map<string, ImportedLine[]>();
    for (const line of lines) {
      if (!line.player_id) continue;
      const list = linesByPlayer.get(line.player_id) ?? [];
      list.push(line);
      linesByPlayer.set(line.player_id, list);
    }
    if (linesByPlayer.size === 0) return serviceOk([]);

    // Registered in any league leaves a player out: this league has them already,
    // and another league manages the shared record (its jersey, team and details).
    const registered = await readInChunks<{ player_id: string }>(Array.from(linesByPlayer.keys()), (chunk) =>
      db.from('league_players').select('player_id').in('player_id', chunk),
    );
    for (const row of registered) linesByPlayer.delete(row.player_id);
    if (linesByPlayer.size === 0) return serviceOk([]);

    // A record combined into another player for all seasons is that player now.
    const combined = await readAllPages<{ source_player_id: string; seasons: string[] | null }>((from, to) =>
      db
        .from('league_player_merges')
        .select('source_player_id, seasons')
        .eq('league_id', leagueId)
        .is('undone_at', null)
        .order('id')
        .range(from, to),
    );
    for (const merge of combined) if (merge.seasons === null) linesByPlayer.delete(merge.source_player_id);

    const rostered = await readInChunks<{ player_id: string }>(Array.from(linesByPlayer.keys()), (chunk) =>
      db.from('player_team_memberships').select('player_id').in('player_id', chunk).eq('is_active', true),
    );
    for (const row of rostered) linesByPlayer.delete(row.player_id);
    if (linesByPlayer.size === 0) return serviceOk([]);

    type PlayerRef = { id: string; first_name: string; last_name: string; jersey_number: number | null; is_guest_only: boolean | null };
    const players = (
      await readInChunks<PlayerRef>(Array.from(linesByPlayer.keys()), (chunk) =>
        db.from('players').select('id, first_name, last_name, jersey_number, is_guest_only').in('id', chunk),
      )
    ).filter((player) => linesByPlayer.has(player.id) && !player.is_guest_only);

    const newestLines = new Map<string, ImportedLine[]>();
    for (const player of players) newestLines.set(player.id, (linesByPlayer.get(player.id) ?? []).slice().sort(newestFirst));
    const teamIds = new Set<string>();
    const opponentIds = new Set<string>();
    for (const sorted of newestLines.values()) {
      const newest = sorted[0];
      if (newest?.team_id) teamIds.add(newest.team_id);
      else if (newest?.opponent_team_id) opponentIds.add(newest.opponent_team_id);
    }
    const [teams, opponents] = await Promise.all([
      readInChunks<{ id: string; name: string }>(Array.from(teamIds), (chunk) => db.from('teams').select('id, name').in('id', chunk)),
      readInChunks<{ id: string; name: string }>(Array.from(opponentIds), (chunk) =>
        db.from('opponent_teams').select('id, name').in('id', chunk),
      ),
    ]);
    const teamNames = new Map(teams.map((team) => [team.id, team.name]));
    const opponentNames = new Map(opponents.map((team) => [team.id, team.name]));

    const result: HistoricalLeaguePlayer[] = players.map((player) => {
      const sorted = newestLines.get(player.id) ?? [];
      const seasons = Array.from(new Set(sorted.map((line) => importedSeasonName(line.season_label, line.season_year))));
      return {
        playerId: player.id,
        firstName: player.first_name,
        lastName: player.last_name,
        jerseyNumber: player.jersey_number ?? sorted.find((line) => line.jersey_number !== null)?.jersey_number ?? null,
        lastTeamName: sorted[0] ? lineTeamName(sorted[0], teamNames, opponentNames) : null,
        lastSeason: seasons[0] ?? '',
        seasons,
      };
    });
    result.sort((a, b) => a.lastName.localeCompare(b.lastName) || a.firstName.localeCompare(b.firstName));
    return serviceOk(result);
  } catch (error) {
    return failed('listHistoricalLeaguePlayers', leagueId, actorUserId, error);
  }
}

/**
 * Registers a player from the league's imported history in the league, as a
 * free agent or on one of its teams, through
 * `fn_register_historical_league_player`: the same record, so their imported
 * seasons and new games stay one player.
 */
export async function registerHistoricalLeaguePlayer(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<LeaguePlayerCreatedResponse>> {
  const parsed = registerHistoricalLeaguePlayerSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const input = parsed.data;

  const access = await authorizeLeagueStaff(db, actorUserId, input.leagueId, { requireAdmin: true, forbiddenMessage: ADMIN_ONLY });
  if (!access.ok) return access;

  const { data, error } = await db.rpc('fn_register_historical_league_player', {
    p_league_id: input.leagueId,
    p_player_id: input.playerId,
    p_date_of_birth: input.dateOfBirth ?? null,
    p_jersey_number: input.jerseyNumber ?? null,
    p_primary_position: input.primaryPosition ?? null,
    p_team_id: input.teamId ?? null,
    p_actor: actorUserId,
  });
  if (error) return rpcFailure('registerHistoricalLeaguePlayer', input.leagueId, actorUserId, error);
  return serviceOk({ playerId: (data as { id: string }).id });
}

export interface HistoricalLeaguePlayerDetails {
  playerId: string;
  firstName: string;
  lastName: string;
  jerseyNumber: number | null;
  primaryPosition: string | null;
  bats: string | null;
  throws: string | null;
  dateOfBirth: string | null;
  graduationYear: number | null;
  hasAccount: boolean;
}

const NOT_IN_HISTORY = 'That player isn’t in this league’s history.';
const REBUILD_PENDING_NOTE = 'Saved. The stats will finish updating within six hours.';

/** A history player's details for the edit form; league admins only. */
export async function loadHistoricalLeaguePlayer(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<HistoricalLeaguePlayerDetails>> {
  const parsed = leagueAdminPlayerInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { leagueId, playerId } = parsed.data;

  const access = await authorizeLeagueStaff(db, actorUserId, leagueId, { requireAdmin: true, forbiddenMessage: ADMIN_ONLY });
  if (!access.ok) return access;

  // The same history rule the list and the edit hold to, so a player since
  // registered elsewhere or put on a roster isn't readable from here.
  const { data: isHistory, error: historyError } = await db.rpc('is_league_history_player', {
    p_league_id: leagueId,
    p_player_id: playerId,
  });
  if (historyError) {
    console.error(`[league-players] loadHistoricalLeaguePlayer history check failed league=${leagueId} player=${playerId} actor=${actorUserId}:`, historyError);
    return serviceError('failed', 'Something went wrong. Please try again.');
  }
  if (isHistory !== true) return serviceError('not_found', NOT_IN_HISTORY);

  try {

    const { data: player, error: playerError } = await db
      .from('players')
      .select('id, first_name, last_name, jersey_number, primary_position, bats, throws, date_of_birth, graduation_year, user_id')
      .eq('id', playerId)
      .maybeSingle();
    if (playerError) throw playerError;
    if (!player) return serviceError('not_found', NOT_IN_HISTORY);

    const row = player as {
      id: string;
      first_name: string;
      last_name: string;
      jersey_number: number | null;
      primary_position: string | null;
      bats: string | null;
      throws: string | null;
      date_of_birth: string | null;
      graduation_year: number | null;
      user_id: string | null;
    };
    return serviceOk({
      playerId: row.id,
      firstName: row.first_name,
      lastName: row.last_name,
      jerseyNumber: row.jersey_number,
      primaryPosition: row.primary_position,
      bats: row.bats,
      throws: row.throws,
      dateOfBirth: row.date_of_birth,
      graduationYear: row.graduation_year,
      hasAccount: row.user_id !== null,
    });
  } catch (error) {
    return failed('loadHistoricalLeaguePlayer', leagueId, actorUserId, error);
  }
}

const CHANGE_COLUMNS = {
  firstName: 'first_name',
  lastName: 'last_name',
  dateOfBirth: 'date_of_birth',
  jerseyNumber: 'jersey_number',
  primaryPosition: 'primary_position',
  bats: 'bats',
  throws: 'throws',
  graduationYear: 'graduation_year',
} as const;

/**
 * Edits a history player's details through `fn_update_historical_league_player`.
 * A name change rewrites the name on their snapshot lines, so the seasons they
 * appear in are rebuilt; when that fails the edit still stands and the note says
 * the scheduled rebuild will finish it.
 */
export async function updateHistoricalLeaguePlayer(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<{ playerId: string; note: string | null }>> {
  const parsed = updateHistoricalLeaguePlayerSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const input = parsed.data;

  const access = await authorizeLeagueStaff(db, actorUserId, input.leagueId, { requireAdmin: true, forbiddenMessage: ADMIN_ONLY });
  if (!access.ok) return access;

  const changes: Record<string, unknown> = {};
  for (const [key, column] of Object.entries(CHANGE_COLUMNS)) {
    const value = input[key as keyof typeof CHANGE_COLUMNS];
    if (value !== undefined) changes[column] = value;
  }
  if (Object.keys(changes).length === 0) return serviceOk({ playerId: input.playerId, note: null });

  const { data, error } = await db.rpc('fn_update_historical_league_player', {
    p_league_id: input.leagueId,
    p_player_id: input.playerId,
    p_changes: changes,
    p_actor: actorUserId,
  });
  if (error) return rpcFailure('updateHistoricalLeaguePlayer', input.leagueId, actorUserId, error);
  if (data !== true) return serviceOk({ playerId: input.playerId, note: null });

  let rebuilt = false;
  try {
    const lines = await readLeagueLines(db, input.leagueId, [input.playerId]);
    rebuilt = await rebuildSeasons(db, input.leagueId, seasonsOf(lines), actorUserId, 'league.player-edit');
  } catch (rebuildError) {
    reportError('league.player-edit', rebuildError, {
      userId: actorUserId,
      details: { leagueId: input.leagueId, playerId: input.playerId },
    });
  }
  return serviceOk({ playerId: input.playerId, note: rebuilt ? null : REBUILD_PENDING_NOTE });
}
