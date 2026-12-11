import type { SupabaseClient } from '@supabase/supabase-js';
import { FEATURE_CATALOG, type Feature } from '@baseball/shared';
import { loadTeamFeatures } from '@/lib/features/effective-features';
import { serviceError, type ServiceResult } from './result';

/**
 * The refusal a service returns when the team's plan lacks a feature: the
 * same `forbidden` answer everywhere, naming the feature as the plan matrix
 * and the pricing page do.
 */
export function planRefusal(feature: Feature): ServiceResult<never> {
  return serviceError('forbidden', planRefusalMessage(feature));
}

export function planRefusalMessage(feature: Feature): string {
  const label = FEATURE_CATALOG.find((entry) => entry.key === feature)?.label ?? feature;
  return `This team's plan doesn't include ${label}.`;
}

/**
 * Null when the team's effective features include `feature` (tier map,
 * add-ons and overrides, **PlanFeature**), else the plan refusal. Call it once
 * the actor is authorized, so a stranger learns nothing about the plan.
 */
export async function requireTeamFeature(
  db: SupabaseClient,
  teamId: string,
  feature: Feature,
): Promise<ServiceResult<never> | null> {
  const features = await loadTeamFeatures(db, teamId);
  return features.has(feature) ? null : planRefusal(feature);
}
