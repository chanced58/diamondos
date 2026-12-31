import type { SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/stateless-client';
import { getSubscriptionForTeam, getLeagueForTeam } from '@baseball/database';
import { resolveLeagueTier } from './league-tier';
import { SubscriptionTier } from '@baseball/shared';

/**
 * Resolves the effective subscription tier for a team.
 *
 * Resolution order:
 * 1. Direct team subscription (active/trial) → return that tier
 * 2. Team belongs to a league → the league's plan (the higher of the league's
 *    and its organization's, see resolveLeagueTier)
 * 3. Default → free
 *
 * A tournament-only team is then raised to at least Starter, as
 * `private.entity_plan_tier` does.
 */
export async function getTeamTier(teamId: string): Promise<SubscriptionTier> {
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceRoleKey) return SubscriptionTier.FREE;

  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, serviceRoleKey);
  return resolveTeamTier(db, teamId);
}

/** {@link getTeamTier} with a caller-supplied service-role client. */
export async function resolveTeamTier(db: SupabaseClient, teamId: string): Promise<SubscriptionTier> {
  return (await resolveTeamPlan(db, teamId)).tier;
}

export interface TeamPlan {
  tier: SubscriptionTier;
  /** Whether a paid league or organization plan decides it, which adds the league tools. */
  fromLeague: boolean;
}

/** {@link resolveTeamTier}, saying whether the plan is the team's league's. */
export async function resolveTeamPlan(db: SupabaseClient, teamId: string): Promise<TeamPlan> {
  const plan = await resolvePlan(db, teamId);
  // Only Free is below the Starter a tournament-only team is raised to.
  if (plan.tier !== SubscriptionTier.FREE) return plan;
  return (await isTournamentOnlyTeam(db, teamId)) ? { tier: SubscriptionTier.STARTER, fromLeague: false } : plan;
}

async function resolvePlan(db: SupabaseClient, teamId: string): Promise<TeamPlan> {
  try {
    // 1. Check for a direct team subscription
    const teamSub = await getSubscriptionForTeam(db, teamId);
    if (teamSub) {
      return { tier: toTier(teamSub.tier), fromLeague: false };
    }

    // 2. The team's league's plan: the higher of the league's and its organization's
    const league = await getLeagueForTeam(db, teamId);
    if (league) {
      const tier = await resolveLeagueTier(db, league.id);
      return { tier, fromLeague: tier !== SubscriptionTier.FREE };
    }
  } catch (err) {
    console.error(`[team-tier] Failed to resolve tier for team ${teamId}:`, err);
  }

  // 3. Default to free (fail-closed)
  return { tier: SubscriptionTier.FREE, fromLeague: false };
}

/** Whether the team was made for a tournament; a failed read logs and answers false. */
async function isTournamentOnlyTeam(db: SupabaseClient, teamId: string): Promise<boolean> {
  try {
    const { data, error } = await db
      .from('tournament_teams')
      .select('tournament_id')
      .eq('team_id', teamId)
      .eq('is_tournament_only', true)
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    return data !== null;
  } catch (err) {
    console.error(`[team-tier] Failed to read tournaments for team ${teamId}:`, err);
    return false;
  }
}

/** Safely convert a DB tier string to the SubscriptionTier enum. */
export function toTier(value: string): SubscriptionTier {
  if (value === 'starter') return SubscriptionTier.STARTER;
  if (value === 'pro') return SubscriptionTier.PRO;
  // enterprise reads as the top app tier; anything unknown is free
  if (value === 'all_star' || value === 'enterprise') return SubscriptionTier.ALL_STAR;
  return SubscriptionTier.FREE;
}
