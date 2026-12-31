import type { SupabaseClient } from '@supabase/supabase-js';
import { getTournamentTeamOptions, type TournamentTeamOption } from '@baseball/database';
import { COACH_ROLES, Feature } from '@baseball/shared';
import { isPlatformAdmin } from '@/lib/auth/platform-admin-landing';
import { loadFeatures } from '@/lib/features/effective-features';
import { readEntityPlans } from '@/lib/services/plan-features/entity-features';

/**
 * Who has Tournaments. Each tournament follows its own team's plan, whichever
 * team is active; `create_tournament` (20270103000003) holds the rule for
 * creating one, and these only decide what the pages offer.
 */

/** The given teams whose plan includes tournaments. */
export async function tournamentTeamIds(db: SupabaseClient, teamIds: string[]): Promise<Set<string>> {
  const features = await loadFeatures(db, 'team', teamIds);
  return new Set([...features].filter(([, teamFeatures]) => teamFeatures.has(Feature.TOURNAMENTS)).map(([id]) => id));
}

export interface TournamentChoices {
  /** The teams the user heads that may be entered. */
  teams: TournamentTeamOption[];
  /** The user may create a separate tournament team. */
  canCreateTeam: boolean;
}

/** What the user may enter in a new tournament. `db` is a service-role client: plans aren't readable by users. */
export async function loadTournamentChoices(db: SupabaseClient, userId: string): Promise<TournamentChoices> {
  const [admin, headed, coached] = await Promise.all([
    isPlatformAdmin(db, userId),
    getTournamentTeamOptions(db, userId),
    readCoachedTeamIds(db, userId),
  ]);
  const withTournaments = await tournamentTeamIds(db, coached);
  return {
    teams: headed.filter((team) => withTournaments.has(team.id)),
    canCreateTeam: admin || (await someHasOwnPlan(db, [...withTournaments])),
  };
}

async function readCoachedTeamIds(db: SupabaseClient, userId: string): Promise<string[]> {
  const { data, error } = await db
    .from('team_members')
    .select('team_id')
    .eq('user_id', userId)
    .eq('is_active', true)
    .in('role', [...COACH_ROLES]);
  if (error) throw error;
  return (data ?? []).map((row) => row.team_id as string);
}

/**
 * Whether any of the teams has its plan from more than being a tournament
 * team. True when that can't be read: the database decides on submit.
 */
async function someHasOwnPlan(db: SupabaseClient, teamIds: string[]): Promise<boolean> {
  if (teamIds.length === 0) return false;
  try {
    const plans = await readEntityPlans(db, 'team', teamIds);
    return teamIds.some((id) => plans.get(id)?.source_entity_type !== 'tournament');
  } catch (error) {
    console.error('[tournaments] plan source read failed:', error);
    return true;
  }
}
