import type { SupabaseClient } from '@supabase/supabase-js';

export interface LeagueOrganizationLink {
  name: string;
  slug: string;
}

/**
 * The organization a league page links to ("Part of X →"): its name and slug,
 * or null for an automatic (one-league) organization, which has no home page.
 * A failed read logs and gives null, so the league page still renders.
 */
export async function loadLeagueOrganizationLink(
  db: SupabaseClient,
  organizationId: string | null | undefined,
): Promise<LeagueOrganizationLink | null> {
  if (!organizationId) return null;
  const { data, error } = await db.from('organizations').select('name, slug, auto_created').eq('id', organizationId).maybeSingle();
  if (error) {
    console.error(`[league-home] organization read failed organization=${organizationId}: ${error.message}`);
    return null;
  }
  const organization = data as { name: string; slug: string; auto_created: boolean | null } | null;
  if (!organization || organization.auto_created === true) return null;
  return { name: organization.name, slug: organization.slug };
}
