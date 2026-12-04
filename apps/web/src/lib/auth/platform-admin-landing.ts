import type { SupabaseClient } from '@supabase/supabase-js';

/** Cookie the middleware sets when a user visits /teams/[id]/*. */
export const ACTIVE_TEAM_COOKIE = 'active-team-id';

/**
 * Where a signed-in platform admin lands instead of the dashboard: the admin
 * panel, unless they have entered a team (the active-team cookie is set).
 */
export function platformAdminLanding(input: {
  isPlatformAdmin: boolean;
  activeTeamId: string | null | undefined;
}): '/admin' | null {
  if (!input.isPlatformAdmin) return null;
  return input.activeTeamId ? null : '/admin';
}

export async function isPlatformAdmin(db: SupabaseClient, userId: string): Promise<boolean> {
  const { data, error } = await db
    .from('user_profiles')
    .select('is_platform_admin')
    .eq('id', userId)
    .maybeSingle();
  if (error) {
    console.error(`[auth] platform admin check failed user=${userId}`, error.message);
    return false;
  }
  return data?.is_platform_admin === true;
}
