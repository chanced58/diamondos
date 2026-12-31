import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/stateless-client';
import { DEFAULT_TIER_FEATURES } from '@baseball/shared';
import { reportError } from '@/lib/errors/report-error';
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
    return { free: DEFAULT_TIER_FEATURES.free, starter: DEFAULT_TIER_FEATURES.starter, pro: DEFAULT_TIER_FEATURES.pro };
  }
}

export async function loadPricingModel(): Promise<PricingModel> {
  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  return buildPricingModel(await loadTierFeatureMap(db));
}
