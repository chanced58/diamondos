import type { SupabaseClient } from '@supabase/supabase-js';
import { setLeaguePlayersMayBeMinorsInputSchema } from '@baseball/shared';
import { authorizeLeagueStaff } from './authorize';
import { invalidInput, serviceError, serviceOk, type ServiceResult } from '../result';

const ADMIN_ONLY = 'Only league admins can change this.';

/**
 * The league's "players may be minors" switch (`leagues.players_may_be_minors`):
 * when on, its player pages are visible only to signed-in people in the
 * league. League admins and platform admins change it; RLS lets any league
 * staff update `leagues`, so the admin rule lives here.
 */
export async function setLeaguePlayersMayBeMinors(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<{ playersMayBeMinors: boolean }>> {
  const parsed = setLeaguePlayersMayBeMinorsInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { leagueId, playersMayBeMinors } = parsed.data;

  const access = await authorizeLeagueStaff(db, actorUserId, leagueId, {
    requireAdmin: true,
    allowPlatformAdmin: true,
    forbiddenMessage: ADMIN_ONLY,
  });
  if (!access.ok) return access;

  const { error } = await db.from('leagues').update({ players_may_be_minors: playersMayBeMinors }).eq('id', leagueId);
  if (error) {
    console.error(`[league-minors] setLeaguePlayersMayBeMinors failed league=${leagueId} actor=${actorUserId}:`, error);
    return serviceError('failed', 'Something went wrong. Please try again.');
  }
  return serviceOk({ playersMayBeMinors });
}
