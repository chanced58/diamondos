import type { SupabaseClient } from '@supabase/supabase-js';
import { Feature, UserRole } from '@baseball/shared';
import { requireTeamFeature } from '../plan-gate';
import type { ServiceResult } from '../result';

/**
 * Null when a member or invitation may change from `currentRole` to
 * `nextRole` under the plan's parent access, else the plan refusal. Making
 * someone a parent adds a parent as inviting one does, so it needs
 * `parent_access`; someone who is a parent already keeps the role on any plan.
 */
export async function refuseNewParentRole(
  db: SupabaseClient,
  teamId: string,
  currentRole: string | null | undefined,
  nextRole: string | null | undefined,
): Promise<ServiceResult<never> | null> {
  if (nextRole !== UserRole.PARENT || currentRole === UserRole.PARENT) return null;
  return requireTeamFeature(db, teamId, Feature.PARENT_ACCESS);
}
