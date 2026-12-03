import type { SupabaseClient } from '@supabase/supabase-js';
import { serviceError, serviceOk, type ServiceResult } from '../result';

export interface ImportActorAccess {
  /** `setupComplete`: the league finished setup, the only kind history goes into. */
  league: { id: string; name: string; setupComplete: boolean };
  isPlatformAdmin: boolean;
}

/** Why history can't go into a league that hasn't finished setup. */
export const LEAGUE_NOT_SET_UP_MESSAGE = 'Finish setting up this league before importing its history.';

/**
 * History goes only into a league that has finished setup (the database's
 * import_batches trigger and import functions hold the same rule).
 */
export function refuseUnreadyLeague(access: ImportActorAccess): ServiceResult<never> | null {
  return access.league.setupComplete ? null : serviceError('conflict', LEAGUE_NOT_SET_UP_MESSAGE);
}

/**
 * Who may import a league's history: a platform admin (any league, no seat
 * needed) or an active league admin of that league — the same rule as the
 * database's `can_manage_league_import`, which every import function rechecks.
 * Anyone else gets not_found, so a league's existence isn't revealed.
 */
export async function authorizeImportActor(
  db: SupabaseClient,
  actorUserId: string,
  leagueId: string,
): Promise<ServiceResult<ImportActorAccess>> {
  const [leagueResult, profileResult, seatResult] = await Promise.all([
    db.from('leagues').select('id, name, setup_completed_at').eq('id', leagueId).maybeSingle(),
    db.from('user_profiles').select('is_platform_admin').eq('id', actorUserId).maybeSingle(),
    db
      .from('league_staff')
      .select('role')
      .eq('league_id', leagueId)
      .eq('user_id', actorUserId)
      .eq('is_active', true)
      .eq('role', 'league_admin')
      .limit(1),
  ]);
  const failure = leagueResult.error ?? profileResult.error ?? seatResult.error;
  if (failure) {
    console.error(`[historical-import] authorize failed league=${leagueId} actor=${actorUserId}:`, failure);
    return serviceError('failed', 'Something went wrong. Please try again.');
  }

  const isPlatformAdmin =
    (profileResult.data as { is_platform_admin?: boolean } | null)?.is_platform_admin === true;
  const isLeagueAdmin = (seatResult.data ?? []).length > 0;
  const league = leagueResult.data as { id: string; name: string; setup_completed_at: string | null } | null;
  if (!league || (!isPlatformAdmin && !isLeagueAdmin)) {
    return serviceError('not_found', 'League not found.');
  }
  return serviceOk({
    league: { id: league.id, name: league.name, setupComplete: league.setup_completed_at !== null },
    isPlatformAdmin,
  });
}
