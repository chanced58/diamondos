import type { SupabaseClient } from '@supabase/supabase-js';
import { getSubscriptionForLeague, getSubscriptionForOrganization } from '@baseball/database';
import { Feature, SubscriptionTier, hasFeature, higherTier, type PlanTier } from '@baseball/shared';
import { toTier } from '@/lib/team-tier';

/**
 * The plan a league gets: the higher of its own subscription and its
 * organization's, else free. Each read fails closed on its own: an error logs
 * and that plan reads free.
 */
export async function resolveLeagueTier(db: SupabaseClient, leagueId: string): Promise<SubscriptionTier> {
  let tier: PlanTier = 'free';
  try {
    const sub = await getSubscriptionForLeague(db, leagueId);
    if (sub) tier = sub.tier as PlanTier;
  } catch (err) {
    console.error(`[league-tier] Failed to resolve tier for league ${leagueId}:`, err);
  }
  try {
    const { data, error } = await db.from('leagues').select('organization_id').eq('id', leagueId).maybeSingle();
    if (error) throw error;
    const organizationId = (data as { organization_id: string | null } | null)?.organization_id;
    if (organizationId) {
      const organizationSub = await getSubscriptionForOrganization(db, organizationId);
      if (organizationSub) tier = higherTier(tier, organizationSub.tier as PlanTier);
    }
  } catch (err) {
    console.error(`[league-tier] Failed to read the organization plan for league ${leagueId}:`, err);
  }
  return toTier(tier);
}

/** League links show when either the team's or the league's plan includes league management. */
export function canShowLeagueNav(
  teamTier: SubscriptionTier | undefined,
  leagueTier: SubscriptionTier | undefined,
): boolean {
  return (
    (teamTier !== undefined && hasFeature(teamTier, Feature.LEAGUE_MANAGEMENT)) ||
    (leagueTier !== undefined && hasFeature(leagueTier, Feature.LEAGUE_MANAGEMENT))
  );
}
