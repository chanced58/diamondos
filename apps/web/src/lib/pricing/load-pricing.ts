import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/stateless-client';
import { DEFAULT_TIER_FEATURES, LEAGUE_PLAN_FEATURES } from '@baseball/shared';
import { reportError } from '@/lib/errors/report-error';
import { buildLeaguePricingModel, type LeaguePricingModel } from './league-pricing';
import { buildPricingModel, tierFeatureMapFromRows, type PricingModel, type TierFeatureMap } from './pricing-plans';

/**
 * The tier map the pricing page shows: `plan_tier_features` (service role, as
 * RLS lets nobody else read it), so an edit at /admin/plans shows here too.
 * A failed read falls back to the defaults in @baseball/shared and is
 * reported, rather than failing the public page.
 */
export async function loadTierFeatureMap(db: SupabaseClient): Promise<TierFeatureMap> {
  try {
    const { data, error } = await db.from('plan_tier_features').select('tier, feature');
    if (error) throw error;
    return tierFeatureMapFromRows((data ?? []) as Array<{ tier: string; feature: string }>);
  } catch (error) {
    reportError('pricing.load', error);
    return DEFAULT_TIER_FEATURES;
  }
}

/**
 * What every paid league plan adds to its tier (`plan_league_features`), with
 * the same fallback as the tier map.
 */
export async function loadLeagueFeatures(db: SupabaseClient): Promise<ReadonlySet<string>> {
  try {
    const { data, error } = await db.from('plan_league_features').select('feature');
    if (error) throw error;
    return new Set(((data ?? []) as Array<{ feature: string }>).map((row) => row.feature));
  } catch (error) {
    reportError('pricing.load', error);
    return LEAGUE_PLAN_FEATURES;
  }
}

function serviceClient(): SupabaseClient {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
}

export async function loadPricingModel(): Promise<PricingModel> {
  return buildPricingModel(await loadTierFeatureMap(serviceClient()));
}

export async function loadLeaguePricingModel(): Promise<LeaguePricingModel> {
  const db = serviceClient();
  const [tierFeatures, leagueFeatures] = await Promise.all([loadTierFeatureMap(db), loadLeagueFeatures(db)]);
  return buildLeaguePricingModel(tierFeatures, leagueFeatures);
}
