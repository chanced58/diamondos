import { notFound, redirect } from 'next/navigation';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/stateless-client';
import { createServerClient } from '@/lib/supabase/server';
import type { ServiceResult } from '@/lib/services/result';

/**
 * Shared plumbing for the platform admin tree pages (organizations, leagues,
 * teams, independent teams). The `platform-admin` loaders authorize the actor
 * as a platform admin themselves; the pages map their result codes.
 */

/** The signed-in user (else /login) and a service-role client. */
export async function platformAdminSession(): Promise<{ db: SupabaseClient; userId: string }> {
  const auth = createServerClient();
  const {
    data: { user },
  } = await auth.auth.getUser();
  if (!user) redirect('/login');

  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  return { db, userId: user.id };
}

/** A loader's data; forbidden → /admin, not_found → 404, anything else throws. */
export function pageData<T>(result: ServiceResult<T>, page: string): T {
  if (result.ok) return result.data;
  if (result.code === 'forbidden') redirect('/admin');
  if (result.code === 'not_found') notFound();
  throw new Error(`Could not load ${page}: ${result.error}`);
}

/**
 * Names for the breadcrumbs of a page under an organization (and league).
 * Call after a loader has confirmed the league belongs to the organization.
 */
export async function readCrumbNames(
  db: SupabaseClient,
  organizationId: string,
  leagueId?: string,
): Promise<{ organizationName: string; leagueName: string }> {
  const [organizationRead, leagueRead] = await Promise.all([
    db.from('organizations').select('name').eq('id', organizationId).maybeSingle(),
    leagueId
      ? db.from('leagues').select('name').eq('id', leagueId).eq('organization_id', organizationId).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]);
  const error = organizationRead.error ?? leagueRead.error;
  if (error) {
    console.error(`[platform-admin] breadcrumb names read failed organization=${organizationId} league=${leagueId ?? ''}:`, error);
    throw new Error('Could not load the page.');
  }
  if (!organizationRead.data || (leagueId && !leagueRead.data)) notFound();
  return {
    organizationName: (organizationRead.data as { name: string }).name,
    leagueName: (leagueRead.data as { name: string } | null)?.name ?? '',
  };
}

/** Base URLs of the nested pages. */
export function organizationHref(organizationId: string): string {
  return `/admin/organizations/${organizationId}`;
}

export function leagueHref(organizationId: string, leagueId: string): string {
  return `${organizationHref(organizationId)}/leagues/${leagueId}`;
}
