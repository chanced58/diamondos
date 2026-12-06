import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { isPlatformAdmin } from '@/lib/auth/platform-admin-landing';

/**
 * Which of `leagueIds` the user belongs to, for player pages of leagues whose
 * players may be minors: every league for a platform admin; otherwise a league
 * where they hold an active `league_staff` seat (organization admins hold
 * derived seats there), or where a team they are an active member of is an
 * active member. Reads with the service role; throws with the user id on a
 * read error.
 */
export async function leaguesUserBelongsTo(
  db: SupabaseClient,
  userId: string,
  leagueIds: string[],
): Promise<Set<string>> {
  if (leagueIds.length === 0) return new Set();
  if (await isPlatformAdmin(db, userId)) return new Set(leagueIds);

  const [{ data: seats, error: seatsError }, { data: memberships, error: membershipsError }] = await Promise.all([
    db.from('league_staff').select('league_id').eq('user_id', userId).eq('is_active', true).in('league_id', leagueIds),
    db.from('team_members').select('team_id').eq('user_id', userId).eq('is_active', true),
  ]);
  if (seatsError) throw new Error(`[player-access] league_staff read failed user=${userId}: ${seatsError.message}`);
  if (membershipsError) throw new Error(`[player-access] team_members read failed user=${userId}: ${membershipsError.message}`);

  const belongs = new Set(((seats ?? []) as Array<{ league_id: string }>).map((s) => s.league_id));
  const teamIds = ((memberships ?? []) as Array<{ team_id: string }>).map((m) => m.team_id);
  if (teamIds.length === 0) return belongs;

  const { data: leagueMembers, error: leagueMembersError } = await db
    .from('league_members')
    .select('league_id')
    .eq('is_active', true)
    .in('team_id', teamIds)
    .in('league_id', leagueIds);
  if (leagueMembersError) {
    throw new Error(`[player-access] league_members read failed user=${userId}: ${leagueMembersError.message}`);
  }
  for (const row of (leagueMembers ?? []) as Array<{ league_id: string }>) belongs.add(row.league_id);
  return belongs;
}
