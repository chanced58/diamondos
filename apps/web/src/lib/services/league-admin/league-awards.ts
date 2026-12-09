import type { SupabaseClient } from '@supabase/supabase-js';
import {
  deleteLeagueAwardInputSchema,
  leagueAwardsInputSchema,
  moveLeagueAwardInputSchema,
  saveLeagueAwardInputSchema,
  type AwardRecipient,
  type AwardTeamRef,
} from '@baseball/shared';
import { reportError } from '@/lib/errors/report-error';
import { mergeAwardSeasons, missingChampionSeasons, type AwardSeason } from '@/lib/league-awards/seasons';
import { STALE_EDIT } from '../promotions/promotion-core';
import { invalidInput, serviceError, serviceOk, type ServiceResult } from '../result';
import { concurrentWriteRefusal } from '../write-conflict';
import { loadKnownLeaguePlayers, loadKnownLeagueTeams } from '../league-players/known-league-players';
import { authorizeLeagueStaff, type LeagueStaffAccess } from './authorize';

/**
 * League Admin → Awards: the league's award types (the built-in League
 * Champion and the league's own), with the seasons, teams and players a
 * winner may be. League admins and platform admins only, on any plan. See
 * LeagueAward in CLAUDE.md.
 */

export const AWARDS_ERROR_AREA = 'league.awards';
export const GENERIC_FAILURE = 'Something went wrong. Please try again.';
export const AWARDS_NOT_SET_UP = 'Finish setting up the league first.';
export const CHAMPION_BUILT_IN = "League Champion is built in and can't be changed or deleted.";
const AWARD_LIMIT = 'A league can have at most 30 awards. Delete one first.';
const RECIPIENT_LOCKED = "An award's “Given to” can't change once it has winners.";
const AWARD_NOT_FOUND = 'That award no longer exists. Reload the page.';
const READ_PAGE = 1000;
const ID_CHUNK = 200;

export interface LeagueAwardType {
  id: string;
  name: string;
  description: string;
  recipient: AwardRecipient;
  isChampion: boolean;
  sortOrder: number;
  updatedAt: string;
  winnerCount: number;
}

export interface LeagueAwardWinner {
  id: string;
  awardId: string;
  season: string;
  playerId: string | null;
  /** The player's current name, else the name saved with the winner. Empty for a team award. */
  playerName: string;
  jerseyNumber: number | null;
  /** Null when the team's row is gone. */
  team: AwardTeamRef | null;
  teamName: string;
  note: string;
  updatedAt: string;
}

export interface AwardTeamOption {
  ref: AwardTeamRef;
  name: string;
  /** `league`: in the league now; `past`: a historical team, or one only on old stats or winners. */
  group: 'league' | 'past';
}

export interface AwardPlayerOption {
  playerId: string;
  name: string;
  jerseyNumber: number | null;
  teamName: string | null;
  currentTeam: AwardTeamRef | null;
  /** The team of the player's stat line, per season. */
  seasonTeams: Record<string, AwardTeamRef>;
}

export interface LeagueAwardsAdminView {
  leagueId: string;
  leagueName: string;
  setupComplete: boolean;
  currentSeason: string | null;
  seasons: AwardSeason[];
  /** The champion first, then the custom awards in order. */
  awards: LeagueAwardType[];
  /** In the order they were added. */
  winners: LeagueAwardWinner[];
  teams: AwardTeamOption[];
  players: AwardPlayerOption[];
  missingChampionSeasons: string[];
}

export interface AwardContext {
  seasons: AwardSeason[];
  teams: AwardTeamOption[];
  players: Map<string, AwardPlayerOption>;
  currentSeason: string | null;
}

type PgError = { code?: string; message?: string; details?: string; hint?: string };

export function teamRefKey(ref: AwardTeamRef): string {
  return ref.kind === 'team' ? `team:${ref.teamId}` : `opponent:${ref.opponentTeamId}`;
}

export function teamRefOf(teamId: string | null, opponentTeamId: string | null): AwardTeamRef | null {
  if (teamId) return { kind: 'team', teamId };
  if (opponentTeamId) return { kind: 'opponent', opponentTeamId };
  return null;
}

/** Whether a database error is a unique violation of the named index. */
export function isUniqueViolation(error: PgError | null | undefined, index: string): boolean {
  return error?.code === '23505' && `${error.message ?? ''} ${error.details ?? ''}`.includes(index);
}

/** The answer for a write that failed for no reason the user can act on: a retryable conflict, else a reported failure. */
export function awardWriteFailure<T>(
  error: unknown,
  actorUserId: string,
  details: Record<string, unknown>,
): ServiceResult<T> {
  const concurrent = concurrentWriteRefusal<T>(error);
  if (concurrent) return concurrent;
  reportError(AWARDS_ERROR_AREA, error, { userId: actorUserId, details });
  return serviceError('failed', GENERIC_FAILURE);
}

function readFailure<T>(error: unknown, details: Record<string, unknown>): ServiceResult<T> {
  reportError(AWARDS_ERROR_AREA, error, { details });
  return serviceError('failed', GENERIC_FAILURE);
}

/**
 * League admin (or platform admin) access to a league whose setup is
 * complete: the gate of every awards write.
 */
export async function authorizeAwardsWrite(
  db: SupabaseClient,
  actorUserId: string,
  leagueId: string,
): Promise<ServiceResult<LeagueStaffAccess>> {
  const access = await authorizeLeagueStaff(db, actorUserId, leagueId, { requireAdmin: true, allowPlatformAdmin: true });
  if (!access.ok) return access;
  const { data, error } = await db.from('leagues').select('setup_completed_at').eq('id', leagueId).maybeSingle();
  if (error) return readFailure(error, { leagueId, step: 'authorizeAwardsWrite' });
  if (!(data as { setup_completed_at: string | null } | null)?.setup_completed_at) {
    return serviceError('conflict', AWARDS_NOT_SET_UP);
  }
  return access;
}

async function readAll<T>(
  read: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>,
): Promise<{ rows: T[]; error: unknown }> {
  const rows: T[] = [];
  for (let from = 0; ; from += READ_PAGE) {
    const { data, error } = await read(from, from + READ_PAGE - 1);
    if (error) return { rows, error };
    const page = (Array.isArray(data) ? data : []) as T[];
    rows.push(...page);
    if (page.length < READ_PAGE) return { rows, error: null };
  }
}

async function readByIds<T>(
  db: SupabaseClient,
  table: string,
  columns: string,
  ids: string[],
): Promise<{ rows: T[]; error: unknown }> {
  const rows: T[] = [];
  for (let i = 0; i < ids.length; i += ID_CHUNK) {
    const { data, error } = await db.from(table).select(columns).in('id', ids.slice(i, i + ID_CHUNK));
    if (error) return { rows, error };
    rows.push(...((data ?? []) as T[]));
  }
  return { rows, error: null };
}

type SnapshotPlayerRow = {
  season: string;
  player_id: string;
  team_id: string | null;
  opponent_team_id: string | null;
  scope: string | null;
};
type SnapshotTeamRow = { team_id: string | null; opponent_team_id: string | null };
type WinnerRefRow = { season: string; player_id: string | null; team_id: string | null; opponent_team_id: string | null };
type PlayerRow = {
  id: string;
  first_name: string | null;
  last_name: string | null;
  jersey_number: number | null;
  is_guest_only: boolean | null;
};

function fullName(first: string | null | undefined, last: string | null | undefined): string {
  return `${(first ?? '').trim()} ${(last ?? '').trim()}`.trim();
}

/**
 * What a winner may be, for one league: its seasons (snapshot, current,
 * added here, any with winners), teams (members, historical teams, and teams
 * on its stats or winners — never a league roster record) and players (every
 * non-guest player the league knows, plus those on its stats or winners).
 */
export async function loadAwardContext(db: SupabaseClient, leagueId: string): Promise<ServiceResult<AwardContext>> {
  const [seasonsResult, leagueResult, addedResult, winnersResult, knownTeams, knownPlayers, snapshotPlayers, standings] =
    await Promise.all([
      db.rpc('league_snapshot_seasons', { p_league_id: leagueId }),
      db.from('leagues').select('current_season').eq('id', leagueId).maybeSingle(),
      db.from('league_award_seasons').select('season').eq('league_id', leagueId),
      readAll<WinnerRefRow>((from, to) =>
        db
          .from('league_award_winners')
          .select('season, player_id, team_id, opponent_team_id')
          .eq('league_id', leagueId)
          .order('id')
          .range(from, to),
      ),
      loadKnownLeagueTeams(db, leagueId),
      loadKnownLeaguePlayers(db, leagueId, null),
      readAll<SnapshotPlayerRow>((from, to) =>
        db
          .from('league_player_stat_snapshot')
          .select('season, player_id, team_id, opponent_team_id, scope')
          .eq('league_id', leagueId)
          .order('season')
          .order('player_id')
          .order('scope')
          .order('source')
          .order('team_id')
          .order('opponent_team_id')
          .range(from, to),
      ),
      readAll<SnapshotTeamRow>((from, to) =>
        db
          .from('league_standings_snapshot')
          .select('season, team_id, opponent_team_id')
          .eq('league_id', leagueId)
          .order('season')
          .order('source')
          .order('team_id')
          .order('opponent_team_id')
          .range(from, to),
      ),
    ]);
  const readError =
    seasonsResult.error ?? leagueResult.error ?? addedResult.error ?? winnersResult.error ?? snapshotPlayers.error ?? standings.error;
  if (readError) return readFailure(readError, { leagueId, step: 'loadAwardContext' });
  if (!knownTeams.ok) return knownTeams;
  if (!knownPlayers.ok) return knownPlayers;

  const currentSeason = (leagueResult.data as { current_season: string | null } | null)?.current_season?.trim() || null;
  const winners = winnersResult.rows;

  // Teams.
  const teams: AwardTeamOption[] = [];
  const teamByKey = new Map<string, AwardTeamOption>();
  const addTeam = (option: AwardTeamOption) => {
    const key = teamRefKey(option.ref);
    if (teamByKey.has(key)) return;
    teamByKey.set(key, option);
    teams.push(option);
  };
  for (const team of knownTeams.data.teams) {
    const ref: AwardTeamRef =
      team.kind === 'team' ? { kind: 'team', teamId: team.id } : { kind: 'opponent', opponentTeamId: team.id };
    addTeam({ ref, name: team.name, group: 'league' });
  }
  for (const team of knownTeams.data.historicalTeams) {
    addTeam({ ref: { kind: 'opponent', opponentTeamId: team.id }, name: team.name, group: 'past' });
  }
  const refRows: SnapshotTeamRow[] = [...snapshotPlayers.rows, ...standings.rows, ...winners];
  const extraTeamIds = new Set<string>();
  const extraOpponentIds = new Set<string>();
  for (const row of refRows) {
    if (row.team_id && !teamByKey.has(`team:${row.team_id}`)) extraTeamIds.add(row.team_id);
    if (row.opponent_team_id && !teamByKey.has(`opponent:${row.opponent_team_id}`)) extraOpponentIds.add(row.opponent_team_id);
  }
  const [extraTeams, extraOpponents] = await Promise.all([
    readByIds<{ id: string; name: string }>(db, 'teams', 'id, name', [...extraTeamIds]),
    readByIds<{ id: string; name: string; linked_team_id: string | null }>(
      db,
      'opponent_teams',
      'id, name, linked_team_id',
      [...extraOpponentIds],
    ),
  ]);
  const teamsError = extraTeams.error ?? extraOpponents.error;
  if (teamsError) return readFailure(teamsError, { leagueId, step: 'loadAwardContext.teams' });
  const pastTeams: AwardTeamOption[] = [
    ...extraTeams.rows.map((t): AwardTeamOption => ({ ref: { kind: 'team', teamId: t.id }, name: t.name, group: 'past' })),
    ...extraOpponents.rows
      .filter((t) => !t.linked_team_id)
      .map((t): AwardTeamOption => ({ ref: { kind: 'opponent', opponentTeamId: t.id }, name: t.name, group: 'past' })),
  ].sort((a, b) => a.name.localeCompare(b.name));
  pastTeams.forEach(addTeam);

  // Players.
  const players = new Map<string, AwardPlayerOption>();
  for (const player of knownPlayers.data.values()) {
    players.set(player.playerId, {
      playerId: player.playerId,
      name: fullName(player.firstName, player.lastName),
      jerseyNumber: player.jerseyNumber,
      teamName: player.teamName,
      currentTeam: player.teamId ? { kind: 'team', teamId: player.teamId } : null,
      seasonTeams: {},
    });
  }
  const winnerPlayerIds = new Set(winners.flatMap((w) => (w.player_id ? [w.player_id] : [])));
  const extraPlayerIds = new Set(
    [...snapshotPlayers.rows.map((r) => r.player_id), ...winnerPlayerIds].filter((id) => id && !players.has(id)),
  );
  const extraPlayers = await readByIds<PlayerRow>(
    db,
    'players',
    'id, first_name, last_name, jersey_number, is_guest_only',
    [...extraPlayerIds],
  );
  if (extraPlayers.error) return readFailure(extraPlayers.error, { leagueId, step: 'loadAwardContext.players' });
  for (const row of extraPlayers.rows) {
    if (row.is_guest_only && !winnerPlayerIds.has(row.id)) continue;
    players.set(row.id, {
      playerId: row.id,
      name: fullName(row.first_name, row.last_name),
      jerseyNumber: row.jersey_number,
      teamName: null,
      currentTeam: null,
      seasonTeams: {},
    });
  }
  // A season line (scope 'season') names the player's team that season; a per-team line only when there is none.
  const ordered = [...snapshotPlayers.rows].sort((a, b) => Number(a.scope !== 'season') - Number(b.scope !== 'season'));
  for (const row of ordered) {
    const player = players.get(row.player_id);
    const ref = teamRefOf(row.team_id, row.opponent_team_id);
    if (!player || !ref || player.seasonTeams[row.season] || !teamByKey.has(teamRefKey(ref))) continue;
    player.seasonTeams[row.season] = ref;
  }

  const seasons = mergeAwardSeasons({
    snapshotSeasons: ((seasonsResult.data ?? []) as Array<{ season: string }>).map((row) => row.season),
    currentSeason,
    addedSeasons: ((addedResult.data ?? []) as Array<{ season: string }>).map((row) => row.season),
    winnerSeasons: winners.map((w) => w.season),
  });
  return serviceOk({ seasons, teams, players, currentSeason });
}

type AwardRow = {
  id: string;
  name: string;
  description: string;
  recipient: AwardRecipient;
  is_champion: boolean;
  sort_order: number;
  updated_at: string;
  created_at: string;
};
type WinnerRow = {
  id: string;
  award_id: string;
  season: string;
  player_id: string | null;
  player_name: string;
  team_id: string | null;
  opponent_team_id: string | null;
  team_name: string;
  note: string;
  created_at: string;
  updated_at: string;
};

export async function loadLeagueAwardsAdmin(
  db: SupabaseClient,
  actorUserId: string,
  input: unknown,
): Promise<ServiceResult<LeagueAwardsAdminView>> {
  const parsed = leagueAwardsInputSchema.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  const { leagueId } = parsed.data;
  const access = await authorizeLeagueStaff(db, actorUserId, leagueId, { requireAdmin: true, allowPlatformAdmin: true });
  if (!access.ok) return access;

  const [leagueResult, awardsResult, winnersResult, context] = await Promise.all([
    db.from('leagues').select('name, setup_completed_at').eq('id', leagueId).maybeSingle(),
    db
      .from('league_awards')
      .select('id, name, description, recipient, is_champion, sort_order, updated_at, created_at')
      .eq('league_id', leagueId),
    readAll<WinnerRow>((from, to) =>
      db
        .from('league_award_winners')
        .select('id, award_id, season, player_id, player_name, team_id, opponent_team_id, team_name, note, created_at, updated_at')
        .eq('league_id', leagueId)
        .order('created_at')
        .order('id')
        .range(from, to),
    ),
    loadAwardContext(db, leagueId),
  ]);
  const readError = leagueResult.error ?? awardsResult.error ?? winnersResult.error;
  if (readError) return readFailure(readError, { leagueId, step: 'loadLeagueAwardsAdmin' });
  if (!context.ok) return context;
  const league = leagueResult.data as { name: string; setup_completed_at: string | null } | null;
  if (!league) return serviceError('not_found', 'League not found.');

  const winnerRows = [...winnersResult.rows].sort(
    (a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id),
  );
  const winnerCounts = new Map<string, number>();
  for (const w of winnerRows) winnerCounts.set(w.award_id, (winnerCounts.get(w.award_id) ?? 0) + 1);

  const awards = ((awardsResult.data ?? []) as AwardRow[])
    .sort(
      (a, b) =>
        Number(b.is_champion) - Number(a.is_champion) ||
        a.sort_order - b.sort_order ||
        a.created_at.localeCompare(b.created_at),
    )
    .map(
      (a): LeagueAwardType => ({
        id: a.id,
        name: a.name,
        description: a.description,
        recipient: a.recipient,
        isChampion: a.is_champion,
        sortOrder: a.sort_order,
        updatedAt: a.updated_at,
        winnerCount: winnerCounts.get(a.id) ?? 0,
      }),
    );

  const teamNames = new Map(context.data.teams.map((t) => [teamRefKey(t.ref), t.name]));
  const winners = winnerRows.map((w): LeagueAwardWinner => {
    const team = teamRefOf(w.team_id, w.opponent_team_id);
    const player = w.player_id ? context.data.players.get(w.player_id) : undefined;
    return {
      id: w.id,
      awardId: w.award_id,
      season: w.season,
      playerId: w.player_id,
      playerName: player?.name || w.player_name,
      jerseyNumber: player?.jerseyNumber ?? null,
      team,
      teamName: (team && teamNames.get(teamRefKey(team))) || w.team_name,
      note: w.note,
      updatedAt: w.updated_at,
    };
  });

  const championId = awards.find((a) => a.isChampion)?.id;
  const championSeasons = new Set(winners.filter((w) => w.awardId === championId).map((w) => w.season));
  const players = [...context.data.players.values()].sort((a, b) => a.name.localeCompare(b.name));

  return serviceOk({
    leagueId,
    leagueName: league.name,
    setupComplete: !!league.setup_completed_at,
    currentSeason: context.data.currentSeason,
    seasons: context.data.seasons,
    awards,
    winners,
    teams: context.data.teams,
    players,
    missingChampionSeasons: missingChampionSeasons(context.data.seasons, championSeasons),
  });
}

async function readAward(
  db: SupabaseClient,
  leagueId: string,
  id: string,
): Promise<ServiceResult<{ id: string; is_champion: boolean; updated_at: string }>> {
  const { data, error } = await db
    .from('league_awards')
    .select('id, is_champion, updated_at')
    .eq('id', id)
    .eq('league_id', leagueId)
    .maybeSingle();
  if (error) return readFailure(error, { leagueId, awardId: id, step: 'readAward' });
  if (!data) return serviceError('not_found', AWARD_NOT_FOUND);
  return serviceOk(data as { id: string; is_champion: boolean; updated_at: string });
}

function awardSaveError<T>(error: PgError, name: string, actorUserId: string, details: Record<string, unknown>): ServiceResult<T> {
  if (error.hint === 'award_limit_reached') return serviceError('conflict', AWARD_LIMIT);
  if (error.hint === 'award_recipient_locked') return serviceError('conflict', RECIPIENT_LOCKED);
  if (error.hint === 'award_champion_built_in') return serviceError('conflict', CHAMPION_BUILT_IN);
  if (isUniqueViolation(error, 'league_awards_league_name_key')) {
    return serviceError('conflict', `The league already has an award called “${name}”.`);
  }
  return awardWriteFailure(error, actorUserId, details);
}

export async function saveLeagueAward(
  db: SupabaseClient,
  actorUserId: string,
  input: unknown,
): Promise<ServiceResult<{ id: string }>> {
  const parsed = saveLeagueAwardInputSchema.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  const { leagueId, id, name, description, recipient, expectedUpdatedAt } = parsed.data;
  const access = await authorizeAwardsWrite(db, actorUserId, leagueId);
  if (!access.ok) return access;

  if (!id) {
    const { data, error } = await db.rpc('insert_league_award', {
      p_league_id: leagueId,
      p_name: name,
      p_description: description,
      p_recipient: recipient,
      p_actor: actorUserId,
    });
    if (error) return awardSaveError(error, name, actorUserId, { leagueId, step: 'insertLeagueAward' });
    return serviceOk({ id: data as string });
  }

  const existing = await readAward(db, leagueId, id);
  if (!existing.ok) return existing;
  if (existing.data.is_champion) return serviceError('conflict', CHAMPION_BUILT_IN);
  if (existing.data.updated_at !== expectedUpdatedAt) return serviceError('conflict', STALE_EDIT);
  const { data, error } = await db
    .from('league_awards')
    .update({ name, description, recipient })
    .eq('id', id)
    .eq('league_id', leagueId)
    .eq('updated_at', expectedUpdatedAt)
    .select('id');
  if (error) return awardSaveError(error, name, actorUserId, { leagueId, awardId: id, step: 'updateLeagueAward' });
  if (!data || (data as unknown[]).length === 0) return serviceError('conflict', STALE_EDIT);
  return serviceOk({ id });
}

export async function deleteLeagueAward(
  db: SupabaseClient,
  actorUserId: string,
  input: unknown,
): Promise<ServiceResult<null>> {
  const parsed = deleteLeagueAwardInputSchema.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  const { leagueId, id } = parsed.data;
  const access = await authorizeAwardsWrite(db, actorUserId, leagueId);
  if (!access.ok) return access;
  const existing = await readAward(db, leagueId, id);
  if (!existing.ok) return existing;
  if (existing.data.is_champion) return serviceError('conflict', CHAMPION_BUILT_IN);
  const { error } = await db.from('league_awards').delete().eq('id', id).eq('league_id', leagueId);
  if (error) return awardSaveError(error, '', actorUserId, { leagueId, awardId: id, step: 'deleteLeagueAward' });
  return serviceOk(null);
}

export async function moveLeagueAward(
  db: SupabaseClient,
  actorUserId: string,
  input: unknown,
): Promise<ServiceResult<null>> {
  const parsed = moveLeagueAwardInputSchema.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  const { leagueId, id, direction } = parsed.data;
  const access = await authorizeAwardsWrite(db, actorUserId, leagueId);
  if (!access.ok) return access;
  const existing = await readAward(db, leagueId, id);
  if (!existing.ok) return existing;
  if (existing.data.is_champion) return serviceError('conflict', CHAMPION_BUILT_IN);
  const { error } = await db.rpc('move_league_award', { p_award_id: id, p_direction: direction });
  if (error) return awardSaveError(error, '', actorUserId, { leagueId, awardId: id, step: 'moveLeagueAward' });
  return serviceOk(null);
}
