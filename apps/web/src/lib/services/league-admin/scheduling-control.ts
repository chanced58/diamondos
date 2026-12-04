import type { SupabaseClient } from '@supabase/supabase-js';
import { authorizePlatformAdmin } from '../organizations/authorize';
import { serviceError, serviceOk, type ServiceResult } from '../result';

/**
 * Whether the actor may change who schedules a league's games
 * (`leagues.schedules_games`): platform admins, and an active
 * `organization_staff` seat in the league's organization. A league admin's
 * own seat doesn't count, because an organization admin also holds a derived
 * league_admin seat, so that seat can't tell the two apart.
 */
export async function canChangeLeagueScheduling(
  db: SupabaseClient,
  actorUserId: string,
  leagueId: string,
): Promise<ServiceResult<boolean>> {
  const { data, error } = await db.from('leagues').select('organization_id').eq('id', leagueId).maybeSingle();
  if (error) {
    console.error(`[scheduling-control] league read failed league=${leagueId} actor=${actorUserId}:`, error);
    return serviceError('failed', 'Something went wrong. Please try again.');
  }
  if (!data) return serviceError('not_found', 'League not found.');

  const platformAdmin = await authorizePlatformAdmin(db, actorUserId);
  if (platformAdmin.ok) return serviceOk(true);
  if (platformAdmin.code !== 'forbidden') return platformAdmin;

  const organizationId = (data as { organization_id: string | null }).organization_id;
  if (!organizationId) return serviceOk(false);

  const { data: seat, error: seatError } = await db
    .from('organization_staff')
    .select('id')
    .eq('organization_id', organizationId)
    .eq('user_id', actorUserId)
    .eq('is_active', true)
    .maybeSingle();
  if (seatError) {
    console.error(`[scheduling-control] seat read failed league=${leagueId} actor=${actorUserId}:`, seatError);
    return serviceError('failed', 'Something went wrong. Please try again.');
  }
  return serviceOk(seat != null);
}
