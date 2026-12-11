import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * The roster players and parents see (viewers `seesEveryPlayer` leaves out):
 * teammates by jersey, name and position, and coaches by name and role. It
 * reads no contact column, invitation, parent, stat or disabled player, so
 * none of them can reach the page.
 */
export interface MinimalRoster {
  players: Array<{
    id: string;
    firstName: string;
    lastName: string;
    jerseyNumber: string | null;
    position: string | null;
    /** The viewer's own row or a linked child's: the rows whose player page they may open. */
    canOpen: boolean;
  }>;
  staff: Array<{ id: string; name: string; role: string }>;
}

export const MINIMAL_PLAYER_COLUMNS = 'id, first_name, last_name, jersey_number, primary_position, user_id';

/** Staff roles in the order the list shows them. */
const STAFF_ROLE_ORDER = ['head_coach', 'athletic_director', 'assistant_coach', 'scorekeeper', 'staff'];

type Read<T> = { data: T[] | null; error: { message: string } | null };

function rowsOf<T>(result: Read<T>, what: string, teamId: string): T[] {
  if (result.error) throw new Error(`[minimal-roster] ${what} read failed team=${teamId}: ${result.error.message}`);
  return result.data ?? [];
}

export async function loadMinimalRoster(
  db: SupabaseClient,
  teamId: string,
  viewerUserId: string,
): Promise<MinimalRoster> {
  const [playersResult, staffResult, linksResult] = (await Promise.all([
    db.from('players').select(MINIMAL_PLAYER_COLUMNS).eq('team_id', teamId).eq('is_active', true).order('last_name'),
    db.from('team_members').select('user_id, role').eq('team_id', teamId).eq('is_active', true).in('role', STAFF_ROLE_ORDER),
    db.from('parent_player_links').select('player_id').eq('parent_user_id', viewerUserId),
  ])) as [
    Read<{ id: string; first_name: string; last_name: string; jersey_number: number | string | null; primary_position: string | null; user_id: string | null }>,
    Read<{ user_id: string; role: string }>,
    Read<{ player_id: string }>,
  ];

  const playerRows = rowsOf(playersResult, 'players', teamId);
  const staffRows = rowsOf(staffResult, 'staff', teamId);
  const childIds = new Set(rowsOf(linksResult, 'parent links', teamId).map((link) => link.player_id));

  const profiles = new Map<string, { first_name: string | null; last_name: string | null }>();
  if (staffRows.length > 0) {
    const profileResult = (await db
      .from('user_profiles')
      .select('id, first_name, last_name')
      .in('id', staffRows.map((row) => row.user_id))) as Read<{ id: string; first_name: string | null; last_name: string | null }>;
    for (const profile of rowsOf(profileResult, 'staff names', teamId)) profiles.set(profile.id, profile);
  }

  const players = playerRows.map((row) => ({
    id: row.id,
    firstName: row.first_name,
    lastName: row.last_name,
    jerseyNumber: row.jersey_number === null ? null : String(row.jersey_number),
    position: row.primary_position,
    canOpen: row.user_id === viewerUserId || childIds.has(row.id),
  }));

  const staff = staffRows
    .map((row) => {
      const profile = profiles.get(row.user_id);
      const name = [profile?.first_name, profile?.last_name].filter(Boolean).join(' ') || 'Coach';
      return { id: row.user_id, name, role: row.role, lastName: profile?.last_name ?? '' };
    })
    .sort(
      (a, b) =>
        STAFF_ROLE_ORDER.indexOf(a.role) - STAFF_ROLE_ORDER.indexOf(b.role) ||
        a.lastName.localeCompare(b.lastName) ||
        a.name.localeCompare(b.name),
    )
    .map(({ id, name, role }) => ({ id, name, role }));

  return { players, staff };
}
