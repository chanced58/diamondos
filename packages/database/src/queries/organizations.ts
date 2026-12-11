import type { SupabaseClient } from '@supabase/supabase-js';
import type { LeagueSummary } from './leagues';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyClient = SupabaseClient<any>;

export type OrganizationRow = {
  id: string;
  name: string;
  slug: string;
  logo_url: string | null;
  state_code: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

export async function getOrganizationBySlug(
  client: AnyClient,
  slug: string,
): Promise<OrganizationRow | null> {
  const { data, error } = await client
    .from('organizations')
    .select('id, name, slug, logo_url, state_code, created_by, created_at, updated_at')
    .eq('slug', slug)
    .maybeSingle();
  if (error) throw error;
  return (data as OrganizationRow | null) ?? null;
}

/** Organizations the user is an active admin of, ordered by name. */
export async function getOrganizationsForUser(
  client: AnyClient,
  userId: string,
): Promise<
  Array<{ id: string; name: string; slug: string; logo_url: string | null; auto_created: boolean }>
> {
  const { data, error } = await client
    .from('organization_staff')
    .select('organizations(id, name, slug, logo_url, auto_created)')
    .eq('user_id', userId)
    .eq('is_active', true);
  if (error) throw error;
  const orgs: Array<{
    id: string;
    name: string;
    slug: string;
    logo_url: string | null;
    auto_created: boolean;
  }> = [];
  for (const row of (data ?? []) as any[]) {
    const org = Array.isArray(row.organizations) ? row.organizations[0] : row.organizations;
    if (org) orgs.push({
      id: org.id,
      name: org.name,
      slug: org.slug,
      logo_url: org.logo_url ?? null,
      auto_created: org.auto_created === true,
    });
  }
  return orgs.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

export async function getLeaguesForOrganization(
  client: AnyClient,
  organizationId: string,
): Promise<LeagueSummary[]> {
  const { data, error } = await client
    .from('leagues')
    .select('id, name, description, logo_url, state_code, setup_completed_at, slug')
    .eq('organization_id', organizationId)
    .order('name');
  if (error) throw error;
  return (data ?? []) as LeagueSummary[];
}
