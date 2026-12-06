import type { SupabaseClient } from '@supabase/supabase-js';
import {
  createSeasonInputSchema,
  isCoachRole,
  seasonFor,
  seasonIdInputSchema,
  teamSeasonsInputSchema,
  type CreateSeasonResponse,
  type SeasonWriteResponse,
  type TeamSeasonsResponse,
} from '@baseball/shared';
import { invalidInput, serviceError, serviceOk, type ServiceResult } from '../result';

/**
 * A team's seasons (the web team admin Seasons page), shared by the web
 * actions and the mobile `/api/m/v1/teams/:teamId/seasons` routes. Platform
 * admins and the team's head coaches, assistants and athletic directors
 * list, create, activate and deactivate them; a team has at most one active
 * season (`seasons_one_active_per_team`).
 */

type SeasonRow = { id: string; name: string; start_date: string; end_date: string | null; is_active: boolean };

function failed<T>(action: string, teamId: string, actorUserId: string, error: unknown): ServiceResult<T> {
  console.error(`[seasons] ${action} failed team=${teamId} actor=${actorUserId}:`, error);
  return serviceError('failed', 'Something went wrong. Please try again.');
}

/** Season managers only; a member who can't manage is refused, anyone else learns nothing. */
async function authorizeSeasonManager(db: SupabaseClient, actorUserId: string, teamId: string): Promise<ServiceResult<null>> {
  const [profileResult, membershipResult] = await Promise.all([
    db.from('user_profiles').select('is_platform_admin').eq('id', actorUserId).maybeSingle(),
    db.from('team_members').select('role').eq('team_id', teamId).eq('user_id', actorUserId).eq('is_active', true).maybeSingle(),
  ]);
  if (profileResult.error || membershipResult.error) {
    return failed('authorize', teamId, actorUserId, profileResult.error ?? membershipResult.error);
  }
  if (profileResult.data?.is_platform_admin === true) return serviceOk(null);
  const role = membershipResult.data?.role as string | undefined;
  if (!role) return serviceError('not_found', 'Team not found.');
  if (!isCoachRole(role)) return serviceError('forbidden', 'Only coaches can manage seasons.');
  return serviceOk(null);
}

/** The team's seasons, newest first. */
export async function loadTeamSeasons(db: SupabaseClient, actorUserId: string, rawInput: unknown): Promise<ServiceResult<TeamSeasonsResponse>> {
  const parsed = teamSeasonsInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { teamId } = parsed.data;

  const authorized = await authorizeSeasonManager(db, actorUserId, teamId);
  if (!authorized.ok) return authorized;

  const { data, error } = await db
    .from('seasons')
    .select('id, name, start_date, end_date, is_active')
    .eq('team_id', teamId)
    .order('start_date', { ascending: false });
  if (error) return failed('loadTeamSeasons', teamId, actorUserId, error);

  return serviceOk({
    seasons: ((data ?? []) as SeasonRow[]).map((row) => ({
      seasonId: row.id,
      name: row.name,
      startDate: row.start_date,
      endDate: row.end_date,
      isActive: row.is_active,
    })),
  });
}

/**
 * Creates a Spring, Summer, Fall or Winter season (inactive) unless the team has one
 * by that name, and puts the team's games in its dates that have no season
 * into it.
 */
export async function createTeamSeason(db: SupabaseClient, actorUserId: string, rawInput: unknown): Promise<ServiceResult<CreateSeasonResponse>> {
  const parsed = createSeasonInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { teamId, term, year } = parsed.data;

  const authorized = await authorizeSeasonManager(db, actorUserId, teamId);
  if (!authorized.ok) return authorized;

  const { name, startDate, endDate } = seasonFor(term, year);
  const { data: existing, error: existingError } = await db
    .from('seasons')
    .select('id')
    .eq('team_id', teamId)
    .eq('name', name)
    .maybeSingle();
  if (existingError) return failed('createTeamSeason', teamId, actorUserId, existingError);
  if (existing) return serviceError('conflict', `${name} already exists.`);

  const { data: season, error } = await db
    .from('seasons')
    .insert({ team_id: teamId, name, start_date: startDate, end_date: endDate, is_active: false })
    .select('id')
    .single();
  if (error || !season) return failed('createTeamSeason', teamId, actorUserId, error);
  const seasonId = season.id as string;
  // The season stands either way; games left out can still be given one.
  const attached = await attachDatedGames(db, teamId, seasonId, startDate, endDate);
  if (attached.error) console.error(`[seasons] attaching games failed team=${teamId} season=${seasonId}:`, attached.error);
  return serviceOk({ seasonId, gamesAttached: attached.count });
}

/**
 * Gives a season the team's games in its dates that have no season: how many
 * it took, or the error. Each caller decides whether a failure matters. No
 * authorization: the caller has checked it.
 */
export async function attachDatedGames(
  db: SupabaseClient,
  teamId: string,
  seasonId: string,
  startDate: string,
  endDate: string,
): Promise<{ count: number; error: unknown | null }> {
  const { data: attached, error } = await db
    .from('games')
    .update({ season_id: seasonId })
    .eq('team_id', teamId)
    .is('season_id', null)
    .gte('scheduled_at', `${startDate}T00:00:00`)
    .lte('scheduled_at', `${endDate}T23:59:59`)
    .select('id');
  return { count: (attached ?? []).length, error: error ?? null };
}

/**
 * Makes a season the team's active one, deactivating the one before it (put
 * back if the switch fails, so the team isn't left without one).
 */
export async function setActiveTeamSeason(db: SupabaseClient, actorUserId: string, rawInput: unknown): Promise<ServiceResult<SeasonWriteResponse>> {
  const parsed = seasonIdInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { teamId, seasonId } = parsed.data;

  const authorized = await authorizeSeasonManager(db, actorUserId, teamId);
  if (!authorized.ok) return authorized;
  const switched = await switchTeamSeason(db, teamId, seasonId, actorUserId);
  return switched.ok ? serviceOk({ ok: true }) : switched;
}

/**
 * The switch behind `setActiveTeamSeason` and Start new season, with no
 * authorization (the caller has checked it): makes the season the team's
 * active one in one transaction (`switch_team_active_season`), under a lock
 * on the team's seasons that every switch takes. With `holdForLeagueId`, a
 * team whose active season is another league's current season is left on it
 * and `heldBy` names that league.
 */
export async function switchTeamSeason(
  db: SupabaseClient,
  teamId: string,
  seasonId: string,
  actorUserId: string,
  holdForLeagueId: string | null = null,
): Promise<ServiceResult<{ heldBy: string | null }>> {
  const { data, error } = await db.rpc('switch_team_active_season', {
    p_team_id: teamId,
    p_season_id: seasonId,
    p_hold_for_league_id: holdForLeagueId,
  });
  if (error) {
    if ((error as { hint?: string }).hint === 'season_not_found') return serviceError('not_found', 'Season not found.');
    return failed('switchTeamSeason', teamId, actorUserId, error);
  }
  return serviceOk({ heldBy: (data as string | null) ?? null });
}

/** Leaves the team without an active season. */
export async function deactivateTeamSeason(db: SupabaseClient, actorUserId: string, rawInput: unknown): Promise<ServiceResult<SeasonWriteResponse>> {
  const parsed = seasonIdInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { teamId, seasonId } = parsed.data;

  const authorized = await authorizeSeasonManager(db, actorUserId, teamId);
  if (!authorized.ok) return authorized;

  const { data, error } = await db
    .from('seasons')
    .update({ is_active: false })
    .eq('id', seasonId)
    .eq('team_id', teamId)
    .select('id');
  if (error) return failed('deactivateTeamSeason', teamId, actorUserId, error);
  if ((data ?? []).length === 0) return serviceError('not_found', 'Season not found.');
  return serviceOk({ ok: true });
}
