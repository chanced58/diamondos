import type { SupabaseClient } from '@supabase/supabase-js';

export type PlanEntityType = 'team' | 'league' | 'organization';

const REFRESH = 'Refresh the page to see who can get a new subscription.';

/**
 * Billing's New Subscription offers only the top of each billing tree
 * (`subscriptionEntityOptions`). The form can be open while that changes, so
 * the save checks again: a team that has joined a league, a league that has
 * joined a real organization, or a league's automatic organization is refused,
 * since a plan of its own would override the one it gets from above.
 * Answers the refusal, or null when the entity may get a new subscription.
 */
export async function newSubscriptionRefusal(
  db: SupabaseClient,
  entityType: PlanEntityType,
  entityId: string,
): Promise<string | null> {
  if (entityType === 'team') {
    const { data, error } = await db
      .from('league_members')
      .select('id')
      .eq('team_id', entityId)
      .eq('is_active', true)
      .limit(1);
    if (error) throw error;
    return (data ?? []).length > 0
      ? `This team is in a league now, so it gets its plan from the league. ${REFRESH}`
      : null;
  }

  if (entityType === 'league') {
    const { data, error } = await db
      .from('leagues')
      .select('organizations(auto_created)')
      .eq('id', entityId)
      .maybeSingle();
    if (error) throw error;
    const organization = (data as { organizations: { auto_created: boolean | null } | null } | null)?.organizations;
    return organization && organization.auto_created !== true
      ? `This league is part of an organization now, so it gets its plan from the organization. ${REFRESH}`
      : null;
  }

  const { data, error } = await db.from('organizations').select('auto_created').eq('id', entityId).maybeSingle();
  if (error) throw error;
  return (data as { auto_created: boolean | null } | null)?.auto_created === true
    ? `This organization belongs to a single league; set the plan on the league instead. ${REFRESH}`
    : null;
}
