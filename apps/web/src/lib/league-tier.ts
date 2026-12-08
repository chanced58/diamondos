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

/**
 * The plan an organization's own items (its home page announcements and
 * sponsor ads) get: its own subscription, raised to its league's when it has
 * exactly one league (a one-league organization's plan is stored on the
 * league). Each read fails closed: an error logs and that plan reads free.
 */
export async function resolveOrganizationTier(db: SupabaseClient, organizationId: string): Promise<SubscriptionTier> {
  let tier: PlanTier = 'free';
  try {
    const sub = await getSubscriptionForOrganization(db, organizationId);
    if (sub) tier = sub.tier as PlanTier;
  } catch (err) {
    console.error(`[league-tier] Failed to resolve tier for organization ${organizationId}:`, err);
  }
  try {
    const { data, error } = await db.from('leagues').select('id').eq('organization_id', organizationId).limit(2);
    if (error) throw error;
    const leagues = (data ?? []) as Array<{ id: string }>;
    if (leagues.length === 1) {
      const leagueSub = await getSubscriptionForLeague(db, leagues[0].id);
      if (leagueSub) tier = higherTier(tier, leagueSub.tier as PlanTier);
    }
  } catch (err) {
    console.error(`[league-tier] Failed to read the league plan for organization ${organizationId}:`, err);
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
