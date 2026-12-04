import type { SupabaseClient } from '@supabase/supabase-js';
import { serviceError, serviceOk, type ServiceResult } from '../result';

export interface LeagueStaffAccess {
  league: { id: string; name: string };
  /** `platform_admin` when the actor got in as a platform admin, not by a seat. */
  role: 'league_admin' | 'league_manager' | 'platform_admin';
  isLeagueAdmin: boolean;
}

export interface LeagueStaffOptions {
  requireAdmin: boolean;
  forbiddenMessage?: string;
  /**
   * Also admit a platform admin, as a league admin of any league. Platform
   * admins hold no league seat (`platform_admin_cannot_hold_seat`) and manage
   * leagues from the platform admin panel, so a service that panel calls
   * passes this; services whose rule mirrors a seat-based RLS helper don't.
   */
  allowPlatformAdmin?: boolean;
}

/**
 * The actor's active league staff seat, as `getLeagueAccess` reads it for the
 * web /league/admin pages: staff (admins and managers) read, and with
 * `requireAdmin` only league admins pass. Someone with no seat gets not_found,
 * so a league's existence isn't revealed.
 */
export async function authorizeLeagueStaff(
  db: SupabaseClient,
  actorUserId: string,
  leagueId: string,
  options: LeagueStaffOptions,
): Promise<ServiceResult<LeagueStaffAccess>> {
  const bySeat = await authorizeBySeat(db, actorUserId, leagueId, options);
  if (bySeat.ok || bySeat.code === 'failed' || !options.allowPlatformAdmin) return bySeat;

  const asPlatformAdmin = await authorizeAsPlatformAdmin(db, actorUserId, leagueId);
  return asPlatformAdmin ?? bySeat;
}

async function authorizeBySeat(
  db: SupabaseClient,
  actorUserId: string,
  leagueId: string,
  options: LeagueStaffOptions,
): Promise<ServiceResult<LeagueStaffAccess>> {
  const { data, error } = await db
    .from('league_staff')
    .select('role, leagues(id, name)')
    .eq('league_id', leagueId)
    .eq('user_id', actorUserId)
    .eq('is_active', true)
    .maybeSingle();
  if (error) {
    console.error(`[league-admin] authorizeLeagueStaff failed league=${leagueId} actor=${actorUserId}:`, error);
    return serviceError('failed', 'Something went wrong. Please try again.');
  }
  const row = data as { role: string; leagues: { id: string; name: string } | { id: string; name: string }[] | null } | null;
  const league = Array.isArray(row?.leagues) ? row?.leagues[0] : row?.leagues;
  if (!row || !league || (row.role !== 'league_admin' && row.role !== 'league_manager')) {
    return serviceError('not_found', 'League not found.');
  }
  const isLeagueAdmin = row.role === 'league_admin';
  if (options.requireAdmin && !isLeagueAdmin) {
    return serviceError('forbidden', options.forbiddenMessage ?? 'Only league admins can do that.');
  }
  return serviceOk({ league: { id: league.id, name: league.name }, role: row.role, isLeagueAdmin });
}

/**
 * League admin access for a platform admin (`user_profiles.is_platform_admin`)
 * on a league that exists; null when the actor is not a platform admin, so the
 * seat check's answer stands.
 */
async function authorizeAsPlatformAdmin(
  db: SupabaseClient,
  actorUserId: string,
  leagueId: string,
): Promise<ServiceResult<LeagueStaffAccess> | null> {
  const { data: profile, error: profileError } = await db
    .from('user_profiles')
    .select('is_platform_admin')
    .eq('id', actorUserId)
    .maybeSingle();
  if (profileError) {
    console.error(`[league-admin] platform admin check failed league=${leagueId} actor=${actorUserId}:`, profileError);
    return serviceError('failed', 'Something went wrong. Please try again.');
  }
  if ((profile as { is_platform_admin?: boolean } | null)?.is_platform_admin !== true) return null;

  const { data: league, error: leagueError } = await db.from('leagues').select('id, name').eq('id', leagueId).maybeSingle();
  if (leagueError) {
    console.error(`[league-admin] league read failed league=${leagueId} actor=${actorUserId}:`, leagueError);
    return serviceError('failed', 'Something went wrong. Please try again.');
  }
  if (!league) return serviceError('not_found', 'League not found.');
  const { id, name } = league as { id: string; name: string };
  return serviceOk({ league: { id, name }, role: 'platform_admin', isLeagueAdmin: true });
}
