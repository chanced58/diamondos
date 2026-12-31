import { cookies } from 'next/headers';
import { createClient } from '@/lib/supabase/stateless-client';
import { getTeamsForUser } from '@baseball/database';
import type { SupabaseClient } from '@supabase/supabase-js';
import { chooseActiveTeam } from '@/lib/active-team-choice';
import { ACTIVE_TEAM_COOKIE, isPlatformAdmin } from '@/lib/auth/platform-admin-landing';

export interface ActiveTeam {
  id: string;
  name: string;
  organization?: string | null;
  logo_url?: string | null;
  mascot?: string | null;
  primary_color?: string | null;
  secondary_color?: string | null;
}

const ACTIVE_TEAM_COLUMNS = 'id, name, organization, logo_url, mascot, primary_color, secondary_color';

/**
 * The user's active team and their role on it (null for a platform admin who
 * entered a team they are not on).
 *
 * The `active-team-id` cookie (set by middleware when visiting /teams/[id]/*)
 * picks among the user's own teams; only a platform admin may enter another
 * team through it (`chooseActiveTeam`). Otherwise the first team the user is
 * on. Null if the user has no team.
 *
 * `options.isPlatformAdmin` skips the platform admin lookup when the caller
 * already knows.
 */
export async function resolveActiveTeam(
  supabase: SupabaseClient,
  userId: string,
  options: { isPlatformAdmin?: boolean } = {},
): Promise<{ team: ActiveTeam; role: string | null } | null> {
  const teams = await getTeamsForUser(supabase, userId);
  const cookieTeamId = cookies().get(ACTIVE_TEAM_COOKIE)?.value;
  const memberTeams = teams.map((membership) => ({
    role: membership.role,
    team: membership.teams as ActiveTeam | null,
  }));

  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const db = serviceRoleKey ? createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, serviceRoleKey) : null;

  // The admin check matters only when the cookie names a team the user isn't on.
  const cookieNamesOtherTeam =
    !!cookieTeamId && !memberTeams.some((membership) => membership.team?.id === cookieTeamId);
  const platformAdmin =
    cookieNamesOtherTeam && db
      ? (options.isPlatformAdmin ?? (await isPlatformAdmin(db, userId)))
      : false;

  const choice = chooseActiveTeam({ memberTeams, cookieTeamId, isPlatformAdmin: platformAdmin });
  if (!choice) return null;
  if (choice.kind === 'member') return { team: choice.team, role: choice.role };

  if (!db) return null;
  const { data: enteredTeam, error } = await db
    .from('teams')
    .select(ACTIVE_TEAM_COLUMNS)
    .eq('id', choice.teamId)
    .maybeSingle();
  if (error) {
    console.error(`[active-team] entered team lookup failed user=${userId} team=${choice.teamId}:`, error.message);
    return null;
  }
  if (enteredTeam) return { team: enteredTeam as ActiveTeam, role: null };

  // The entered team is gone: fall back to the admin's own team, if any.
  const ownTeam = chooseActiveTeam({ memberTeams, cookieTeamId: null, isPlatformAdmin: false });
  return ownTeam?.kind === 'member' ? { team: ownTeam.team, role: ownTeam.role } : null;
}

/**
 * Resolves the active team for the current user (see `resolveActiveTeam`).
 * Returns null if the user has no teams.
 */
export async function getActiveTeam(
  supabase: SupabaseClient,
  userId: string,
): Promise<ActiveTeam | null> {
  return (await resolveActiveTeam(supabase, userId))?.team ?? null;
}
