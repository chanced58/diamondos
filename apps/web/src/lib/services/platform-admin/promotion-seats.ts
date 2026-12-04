import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Platform admins hold no organization or league seat (the database refuses a
 * new active one, HINT `platform_admin_cannot_hold_seat`). Promoting a user
 * who still holds one would leave seats the organization sync can no longer
 * give back, so promotion is refused until they are removed.
 *
 * Returns the refusal message naming the organizations and leagues, null when
 * the user holds no seat, or a `failed` message when a read fails.
 */
export async function seatsBlockingPromotion(
  db: SupabaseClient,
  userId: string,
): Promise<{ ok: true; refusal: string | null } | { ok: false; error: string }> {
  const [organizationSeats, leagueSeats] = await Promise.all([
    db.from('organization_staff').select('organizations(name)').eq('user_id', userId).eq('is_active', true),
    db
      .from('league_staff')
      .select('org_granted, direct_role, leagues(name)')
      .eq('user_id', userId)
      .eq('is_active', true),
  ]);
  const readError = organizationSeats.error ?? leagueSeats.error;
  if (readError) {
    console.error(`[platform-admin] seat read before promotion failed user=${userId}:`, readError);
    return { ok: false, error: 'Could not check the user’s organization and league seats. Please try again.' };
  }

  const organizationNames = sortedNames(
    ((organizationSeats.data ?? []) as Array<{ organizations: NamedRow }>).map((seat) => seat.organizations),
  );
  // An organization's seat goes with the organization seat, unless the user
  // also had a role of their own in the league (direct_role).
  const leagueNames = sortedNames(
    ((leagueSeats.data ?? []) as Array<{ org_granted: boolean; direct_role: string | null; leagues: NamedRow }>)
      .filter((seat) => !seat.org_granted || seat.direct_role != null)
      .map((seat) => seat.leagues),
  );
  if (organizationNames.length === 0 && leagueNames.length === 0) return { ok: true, refusal: null };

  const held: string[] = [];
  if (organizationNames.length > 0) held.push(`admin of ${organizationNames.join(', ')}`);
  if (leagueNames.length > 0) held.push(`league staff in ${leagueNames.join(', ')}`);
  return {
    ok: true,
    refusal: `This user is ${held.join(' and ')}. Remove them from those seats first, then make them a platform admin.`,
  };
}

type NamedRow = { name: string } | Array<{ name: string }> | null;

function sortedNames(rows: NamedRow[]): string[] {
  const names = rows.flatMap((row) => (Array.isArray(row) ? row : row ? [row] : []).map((r) => r.name));
  return [...new Set(names)].sort((a, b) => a.localeCompare(b));
}
