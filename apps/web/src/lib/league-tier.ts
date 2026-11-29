import type { SupabaseClient } from '@supabase/supabase-js';
import { getSubscriptionForLeague } from '@baseball/database';
import { Feature, SubscriptionTier, hasFeature } from '@baseball/shared';
import { toTier } from '@/lib/team-tier';

/**
 * The league's own subscription tier, else free. (The organization's plan is
 * added in the billing phase.) Fails closed: a read error logs and reads free.
 */
export async function resolveLeagueTier(db: SupabaseClient, leagueId: string): Promise<SubscriptionTier> {
  try {
    const sub = await getSubscriptionForLeague(db, leagueId);
    if (sub) return toTier(sub.tier);
  } catch (err) {
    console.error(`[league-tier] Failed to resolve tier for league ${leagueId}:`, err);
  }
  return SubscriptionTier.FREE;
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
