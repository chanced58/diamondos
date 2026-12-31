'use server';

import { revalidatePath } from 'next/cache';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/stateless-client';
import { createServerClient } from '@/lib/supabase/server';
import {
  addLeagueDivision,
  removeLeagueDivision,
  removeLeagueTeam,
  setLeagueTeamActive,
  setLeagueTeamDivision,
} from '@/lib/services/league-admin/league-teams';
import { createLeagueManagedTeam, setLeagueSchedulesGames } from '@/lib/services/league-admin/league-managed-teams';
import { removeLeagueStaff } from '@/lib/services/league-admin/league-staff';
import { setLeaguePlayersMayBeMinors } from '@/lib/services/league-admin/league-minors';
import { startLeagueSeason } from '@/lib/services/league-admin/league-seasons';
import type { SeasonTerm, StartLeagueSeasonResult } from '@baseball/shared';
import type { ServiceResult } from '@/lib/services/result';

// Thin wrappers over lib/services/league-admin/league-teams and league-staff,
// shared with the mobile /api/m/v1/league-admin/:leagueId/teams|divisions|staff
// routes; each returns an error message or null.

async function run<T>(action: (db: SupabaseClient, userId: string) => Promise<ServiceResult<T>>): Promise<string | null> {
  const auth = createServerClient();
  const { data: { user } } = await auth.auth.getUser();
  if (!user) return 'Not authenticated — please log in again.';

  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const result = await action(db, user.id);
  if (!result.ok) return result.error;

  revalidatePath('/league/admin');
  return null;
}

export async function addLeagueDivisionAction(leagueId: string, name: string): Promise<string | null> {
  return run((db, userId) => addLeagueDivision(db, userId, { leagueId, name }));
}

export async function removeLeagueDivisionAction(leagueId: string, divisionId: string): Promise<string | null> {
  return run((db, userId) => removeLeagueDivision(db, userId, { leagueId, divisionId }));
}

export async function setLeagueTeamDivisionAction(
  leagueId: string,
  membershipId: string,
  divisionId: string | null,
): Promise<string | null> {
  return run((db, userId) => setLeagueTeamDivision(db, userId, { leagueId, membershipId, divisionId }));
}

export async function setLeagueTeamActiveAction(leagueId: string, membershipId: string, isActive: boolean): Promise<string | null> {
  return run((db, userId) => setLeagueTeamActive(db, userId, { leagueId, membershipId, isActive }));
}

export async function removeLeagueTeamAction(leagueId: string, membershipId: string): Promise<string | null> {
  return run((db, userId) => removeLeagueTeam(db, userId, { leagueId, membershipId }));
}

export async function removeLeagueStaffAction(leagueId: string, staffId: string): Promise<string | null> {
  return run((db, userId) => removeLeagueStaff(db, userId, { leagueId, staffId }));
}

export async function createLeagueManagedTeamAction(
  leagueId: string,
  name: string,
  divisionId?: string,
): Promise<{ error: string } | { teamId: string }> {
  let teamId = '';
  const error = await run(async (db, userId) => {
    const result = await createLeagueManagedTeam(db, userId, { leagueId, name, divisionId });
    if (result.ok) teamId = result.data.teamId;
    return result;
  });
  return error ? { error } : { teamId };
}

export async function setLeagueSchedulesGamesAction(leagueId: string, schedulesGames: boolean): Promise<string | null> {
  return run((db, userId) => setLeagueSchedulesGames(db, userId, { leagueId, schedulesGames }));
}

export async function setLeaguePlayersMayBeMinorsAction(leagueId: string, playersMayBeMinors: boolean): Promise<string | null> {
  return run((db, userId) => setLeaguePlayersMayBeMinors(db, userId, { leagueId, playersMayBeMinors }));
}

/**
 * Start new season, from the league admin page and the platform admin league
 * page; refreshes both and the public league pages.
 */
export async function startLeagueSeasonAction(
  leagueId: string,
  term: SeasonTerm,
  year: number,
): Promise<{ error: string } | { result: StartLeagueSeasonResult }> {
  const auth = createServerClient();
  const { data: { user } } = await auth.auth.getUser();
  if (!user) return { error: 'Not authenticated — please log in again.' };

  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const result = await startLeagueSeason(db, user.id, { leagueId, term, year });
  if (!result.ok) return { error: result.error };

  revalidatePath('/league/admin');
  revalidatePath('/admin/organizations', 'layout');
  revalidatePath('/l/[slug]', 'layout');
  return { result: result.data };
}
