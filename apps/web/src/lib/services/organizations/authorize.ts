import type { SupabaseClient } from '@supabase/supabase-js';
import { serviceError, serviceOk, type ServiceResult } from '../result';

export interface OrganizationAdminAccess {
  organization: { id: string; name: string; slug: string };
}

type OrganizationRef = { id: string; name: string; slug: string };

/**
 * The actor's active organization_staff seat. Someone with no seat gets
 * not_found, so an organization's existence isn't revealed (as
 * authorizeLeagueStaff does for leagues). Platform admins pass only with a seat.
 */
export async function authorizeOrganizationAdmin(
  db: SupabaseClient,
  actorUserId: string,
  organizationId: string,
): Promise<ServiceResult<OrganizationAdminAccess>> {
  const { data, error } = await db
    .from('organization_staff')
    .select('organizations(id, name, slug)')
    .eq('organization_id', organizationId)
    .eq('user_id', actorUserId)
    .eq('is_active', true)
    .maybeSingle();
  if (error) {
    console.error(`[organizations] authorizeOrganizationAdmin failed organization=${organizationId} actor=${actorUserId}:`, error);
    return serviceError('failed', 'Something went wrong. Please try again.');
  }
  const row = data as { organizations: OrganizationRef | OrganizationRef[] | null } | null;
  const organization = Array.isArray(row?.organizations) ? row?.organizations[0] : row?.organizations;
  if (!organization) return serviceError('not_found', 'Organization not found.');
  return serviceOk({ organization: { id: organization.id, name: organization.name, slug: organization.slug } });
}

/** `user_profiles.is_platform_admin`, the DiamondOS staff flag. */
export async function authorizePlatformAdmin(db: SupabaseClient, actorUserId: string): Promise<ServiceResult<true>> {
  const { data, error } = await db.from('user_profiles').select('is_platform_admin').eq('id', actorUserId).maybeSingle();
  if (error) {
    console.error(`[organizations] authorizePlatformAdmin failed actor=${actorUserId}:`, error);
    return serviceError('failed', 'Something went wrong. Please try again.');
  }
  if ((data as { is_platform_admin?: boolean } | null)?.is_platform_admin !== true) {
    return serviceError('forbidden', 'Platform admin access required.');
  }
  return serviceOk(true);
}
