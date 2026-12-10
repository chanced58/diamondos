import type { SupabaseClient } from '@supabase/supabase-js';
import { canActForPlayerLogin } from '@/lib/services/player-development/authorize';

/**
 * Whether the actor may create and edit the recruiting page of the login `ownerUserId`: the owner, or a
 * parent linked to an active roster row of that login who is still an active member of that row's team.
 * The same test gates personal goals (`canActForPlayerLogin`).
 */
export async function canEditRecruitingProfile(
  db: SupabaseClient,
  actorUserId: string,
  ownerUserId: string,
): Promise<boolean> {
  return (await canActForPlayerLogin(db, actorUserId, ownerUserId)).allowed;
}

export interface EditableChildProfile {
  userId: string;
  firstName: string;
}

interface LinkedRow {
  playerId: string;
  teamId: string;
  userId: string;
  firstName: string;
}

function fail(what: string, error: { message?: string }): never {
  throw new Error(`player-profile access: ${what} failed: ${error.message ?? 'unknown error'}`);
}

/** The actor's linked children's active rows that carry a login other than the actor's own. */
async function loadLinkedRowsWithLogin(db: SupabaseClient, actorUserId: string): Promise<LinkedRow[]> {
  const { data, error } = await db
    .from('parent_player_links')
    .select('player_id, players!inner(team_id, user_id, is_active, first_name)')
    .eq('parent_user_id', actorUserId)
    .eq('players.is_active', true);
  if (error) fail('parent link lookup', error);

  type Player = { team_id: string; user_id: string | null; first_name: string };
  return ((data ?? []) as unknown as Array<{ player_id: string; players: Player | Player[] }>).flatMap((link) =>
    (Array.isArray(link.players) ? link.players : [link.players])
      .filter((player) => player.user_id !== null && player.user_id !== actorUserId)
      .map((player) => ({
        playerId: link.player_id,
        teamId: player.team_id,
        userId: player.user_id as string,
        firstName: player.first_name,
      })),
  );
}

/**
 * The children whose recruiting page the actor may edit (`canEditRecruitingProfile`), one entry per child
 * login however many teams the child is on, sorted by first name. A child without a login has no page and
 * is left out.
 */
export async function listEditableChildProfiles(
  db: SupabaseClient,
  actorUserId: string,
): Promise<EditableChildProfile[]> {
  const rows = await loadLinkedRowsWithLogin(db, actorUserId);
  if (rows.length === 0) return [];

  // Active means an active membership on the row's own team, as `canActForPlayerLogin` counts it.
  const { data: memberships, error: membershipError } = await db
    .from('player_team_memberships')
    .select('player_id, team_id')
    .in('player_id', [...new Set(rows.map((row) => row.playerId))])
    .eq('is_active', true);
  if (membershipError) fail('membership lookup', membershipError);
  const activeKeys = new Set(
    ((memberships ?? []) as Array<{ player_id: string; team_id: string }>).map((m) => `${m.player_id}:${m.team_id}`),
  );
  const activeRows = rows.filter((row) => activeKeys.has(`${row.playerId}:${row.teamId}`));
  if (activeRows.length === 0) return [];

  const { data: teams, error: teamsError } = await db
    .from('team_members')
    .select('team_id')
    .eq('user_id', actorUserId)
    .eq('is_active', true)
    .in('team_id', [...new Set(activeRows.map((row) => row.teamId))]);
  if (teamsError) fail('team membership lookup', teamsError);
  const actorTeams = new Set(((teams ?? []) as Array<{ team_id: string }>).map((team) => team.team_id));

  const byLogin = new Map<string, EditableChildProfile>();
  for (const row of activeRows) {
    if (!actorTeams.has(row.teamId) || byLogin.has(row.userId)) continue;
    byLogin.set(row.userId, { userId: row.userId, firstName: row.firstName });
  }
  return [...byLogin.values()].sort((a, b) => a.firstName.localeCompare(b.firstName));
}
