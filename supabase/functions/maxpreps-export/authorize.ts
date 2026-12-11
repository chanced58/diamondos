/**
 * Who may export a team's games to MaxPreps: an active head coach, assistant
 * coach or athletic director of the team, on a plan with `maxpreps_export`
 * (tier map plus overrides, `teamHasFeature`).
 */
import { teamHasFeature, type FeatureClient } from '../_shared/resolve-features.ts';

export const EXPORT_COACH_ROLES = ['head_coach', 'assistant_coach', 'athletic_director'];

/** Why a caller can't export: the status and message the handler answers with. */
export interface ExportRefusal {
  status: 403 | 500;
  error: string;
}

/** Null when `userId` may export `teamId`'s games, else the refusal. */
export async function authorizeExportCaller(
  // Structural (the membership read is a TierQuery), so `deno test` needs no esm.sh types.
  supabase: FeatureClient,
  userId: string,
  teamId: string,
): Promise<ExportRefusal | null> {
  const { data: membership, error } = await supabase
    .from('team_members')
    .select('role')
    .eq('team_id', teamId)
    .eq('user_id', userId)
    .eq('is_active', true)
    .maybeSingle<{ role: string }>();
  if (error) {
    console.error('maxpreps-export: membership lookup failed', { teamId, userId, error });
    return { status: 500, error: 'Could not check your access. Please try again.' };
  }
  if (!membership || !EXPORT_COACH_ROLES.includes(membership.role)) {
    return { status: 403, error: "Only the team's coaches can export to MaxPreps." };
  }

  if (!(await teamHasFeature(supabase, teamId, 'maxpreps_export'))) {
    return { status: 403, error: "This team's plan doesn't include MaxPreps export." };
  }
  return null;
}
