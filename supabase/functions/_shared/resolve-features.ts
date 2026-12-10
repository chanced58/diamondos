import { resolveEffectiveTier, type TierClient } from './resolve-tier.ts';

interface FeatureRow {
  feature: string;
  enabled: boolean;
}

/** Structural client: the resolver RPC plus the tier lookup used as the fallback. */
export interface FeatureClient extends TierClient {
  rpc(
    fn: string,
    args: Record<string, unknown>,
  ): PromiseLike<{ data: FeatureRow[] | null; error: unknown }>;
}

/** Called with the RPC failure; the handler passes `reportEdgeError` so this module stays free of esm.sh types. */
export type FeatureFailureReporter = (error: unknown) => Promise<void> | void;

/**
 * Whether a team's effective plan (tier map plus overrides) enables a feature.
 * If the resolver fails, logs, reports and falls back to the old tier rule
 * (`pitch_count_compliance` was a paid-tier feature), never to "off" for a
 * paying team.
 */
export async function teamHasFeature(
  supabase: FeatureClient,
  teamId: string,
  feature: string,
  reportFailure?: FeatureFailureReporter,
): Promise<boolean> {
  const { data, error } = await supabase.rpc('resolve_entity_features', {
    p_entity_type: 'team',
    p_entity_ids: [teamId],
  });

  if (!error) {
    return (data ?? []).some((row) => row.feature === feature && row.enabled);
  }

  console.error('resolve_entity_features failed; falling back to tier check', { teamId, feature, error });
  try {
    await reportFailure?.(error);
  } catch (reportError) {
    console.error('reporting resolve_entity_features failure threw', reportError);
  }
  return (await resolveEffectiveTier(supabase, teamId)) !== 'free';
}
