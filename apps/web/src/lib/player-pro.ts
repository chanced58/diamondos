import 'server-only';
import { createClient } from '@/lib/supabase/stateless-client';
import { getProfileByUserId } from '@baseball/database';
import type { PlayerProfile } from '@baseball/shared';
import { readPlayerProStates, type PlayerProState } from './player-pro-status';

export const PLAYER_MEDIA_BUCKET = 'player-media';

export type PlayerProStatus = PlayerProState & { profile: PlayerProfile | null };

const NOT_PRO: PlayerProStatus = { isPro: false, source: 'none', sourceName: null, graceUntil: null, profile: null };

/**
 * Resolves Player Pro status and profile for a user using the service role key.
 *
 * Pro = the user's own active/trial player subscription, a team, league or
 * organization plan that includes Player Pro covering their roster spot, or
 * the grace after that coverage ended (`player_pro_status`, RosterPlayerPro).
 */
export async function getPlayerPro(userId: string): Promise<PlayerProStatus> {
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceRoleKey) return NOT_PRO;

  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, serviceRoleKey);

  try {
    const [states, profile] = await Promise.all([
      readPlayerProStates(db, [userId]),
      getProfileByUserId(db, userId),
    ]);
    const state = states.get(userId) ?? NOT_PRO;
    return { ...state, profile };
  } catch (err) {
    console.error(`[player-pro] Failed to resolve Pro status for user ${userId}:`, err);
    return NOT_PRO;
  }
}
