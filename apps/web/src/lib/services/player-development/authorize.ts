import type { SupabaseClient } from '@supabase/supabase-js';
import { isCoachRole, isHeadCoachOrAdRole } from '@baseball/shared';
import { getPlayerAccess, seesEveryPlayer } from '@/lib/roster-access';

/** What an actor may do with one player's goals and notes on one team. */
export interface DevelopmentAccess {
  /** May open the player section and season goals (the coach section needs `isCoach`). */
  canView: boolean;
  /** An active `team_members` role that `isCoachRole` accepts; never a platform admin. */
  isCoach: boolean;
  /** `players.user_id` is the actor and the row is active on the team. */
  isPlayer: boolean;
  /** A parent link to an active row on this team, and the actor is an active team member. */
  isParent: boolean;
  /** Head coach or athletic director: may delete any note. */
  canDeleteAnyNote: boolean;
  /** The login on the player's row, only while the row is active on the team. */
  playerUserId: string | null;
  /** The player's row is active on the team (`players.is_active` and an active membership). */
  rosterActive: boolean;
  /** The player hid personal goals from this team. */
  personalGoalsHidden: boolean;
  /** "First Last" for `author_name`. */
  actorName: string;
}

const FALLBACK_ACTOR_NAME = 'Team member';

function fail(what: string, error: { message?: string }): never {
  throw new Error(`player-development access: ${what} failed: ${error.message ?? 'unknown error'}`);
}

interface PlayerRow {
  user_id: string | null;
  team_id: string;
  is_active: boolean;
}

/**
 * The player's row on `teamId` (active or not, so coaches still see a deactivated player), and whether it
 * is active there: `players.is_active` plus an active membership. `row` is null when the player is not on
 * the team (traded away, or an id from another team).
 */
async function loadRosterRow(
  db: SupabaseClient,
  teamId: string,
  playerId: string,
): Promise<{ row: PlayerRow | null; active: boolean }> {
  const { data, error } = await db
    .from('players')
    .select('user_id, team_id, is_active')
    .eq('id', playerId)
    .eq('team_id', teamId)
    .maybeSingle();
  if (error) fail('player lookup', error);
  const row = data as PlayerRow | null;
  if (!row) return { row: null, active: false };
  if (row.is_active !== true) return { row, active: false };

  const { data: membership, error: membershipError } = await db
    .from('player_team_memberships')
    .select('id')
    .eq('player_id', playerId)
    .eq('team_id', teamId)
    .eq('is_active', true)
    .limit(1)
    .maybeSingle();
  if (membershipError) fail('membership lookup', membershipError);
  return { row, active: Boolean(membership) };
}

async function loadActorName(db: SupabaseClient, actorUserId: string): Promise<string> {
  const { data, error } = await db
    .from('user_profiles')
    .select('first_name, last_name')
    .eq('id', actorUserId)
    .maybeSingle();
  if (error) fail('profile lookup', error);
  const profile = data as { first_name: string | null; last_name: string | null } | null;
  const name = [profile?.first_name, profile?.last_name]
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(' ');
  return name || FALLBACK_ACTOR_NAME;
}

/**
 * Who may read and write one player's goals and notes on one team. Starts from `getPlayerAccess`, then
 * tightens it: the player and parent rights need the roster row active on the team, and a parent also
 * needs an active `team_members` row (taking a parent off a team leaves their link behind). Coaches,
 * staff, league admins and platform admins keep `getPlayerAccess`'s `canView`. `isCoach` comes only from
 * the actor's own team role, so coach notes never reach anyone else.
 */
export async function loadDevelopmentAccess(
  db: SupabaseClient,
  teamId: string,
  playerId: string,
  actorUserId: string,
): Promise<DevelopmentAccess> {
  const access = await getPlayerAccess(db, teamId, playerId, actorUserId);
  const [{ row, active }, actorName] = await Promise.all([
    loadRosterRow(db, teamId, playerId),
    loadActorName(db, actorUserId),
  ]);

  // A player who is not on this team (traded, or an id from another team) has nothing here for anyone.
  if (!row) {
    return {
      canView: false,
      isCoach: false,
      isPlayer: false,
      isParent: false,
      canDeleteAnyNote: false,
      playerUserId: null,
      rosterActive: false,
      personalGoalsHidden: false,
      actorName,
    };
  }

  const role = access.role;
  const isCoach = role !== null && isCoachRole(role);
  const canDeleteAnyNote = isHeadCoachOrAdRole(role);
  const isPlayer = access.canView && active && row.user_id === actorUserId;

  let isParent = false;
  if (access.canView && active && role !== null) {
    const { data: link, error } = await db
      .from('parent_player_links')
      .select('player_id')
      .eq('player_id', playerId)
      .eq('parent_user_id', actorUserId)
      .maybeSingle();
    if (error) fail('parent link lookup', error);
    isParent = Boolean(link);
  }

  const playerUserId = active ? row.user_id : null;
  let personalGoalsHidden = false;
  if (playerUserId) {
    const { data: hidden, error } = await db
      .from('player_personal_goal_hidden_teams')
      .select('team_id')
      .eq('user_id', playerUserId)
      .eq('team_id', teamId)
      .maybeSingle();
    if (error) fail('hidden-teams lookup', error);
    personalGoalsHidden = Boolean(hidden);
  }

  const canView = access.canView && (seesEveryPlayer(access) || isPlayer || isParent);

  return {
    canView,
    isCoach,
    isPlayer,
    isParent,
    canDeleteAnyNote,
    playerUserId,
    rosterActive: active,
    personalGoalsHidden,
    actorName,
  };
}

/**
 * Whether the actor may act as the player with login `playerUserId`: the login itself, or a parent linked
 * to an active row of that login who is still an active member of that row's team.
 */
export async function canActForPlayerLogin(
  db: SupabaseClient,
  actorUserId: string,
  playerUserId: string,
): Promise<{ allowed: boolean; isPlayer: boolean }> {
  if (actorUserId === playerUserId) return { allowed: true, isPlayer: true };

  const { data: links, error } = await db
    .from('parent_player_links')
    .select('player_id, players!inner(team_id, user_id, is_active)')
    .eq('parent_user_id', actorUserId)
    .eq('players.user_id', playerUserId)
    .eq('players.is_active', true);
  if (error) fail('parent link lookup', error);

  const rows = ((links ?? []) as unknown as Array<{
    player_id: string;
    players: { team_id: string } | Array<{ team_id: string }>;
  }>).flatMap((link) =>
    (Array.isArray(link.players) ? link.players : [link.players]).map((player) => ({
      playerId: link.player_id,
      teamId: player.team_id,
    })),
  );
  if (rows.length === 0) return { allowed: false, isPlayer: false };

  // Active means `players.is_active` and an active membership on the row's own team.
  const { data: activeMemberships, error: ptmError } = await db
    .from('player_team_memberships')
    .select('player_id, team_id')
    .in('player_id', rows.map((row) => row.playerId))
    .eq('is_active', true);
  if (ptmError) fail('membership lookup', ptmError);
  const activeKeys = new Set(
    ((activeMemberships ?? []) as Array<{ player_id: string; team_id: string }>).map((m) => `${m.player_id}:${m.team_id}`),
  );
  const teamIds = [...new Set(rows.filter((row) => activeKeys.has(`${row.playerId}:${row.teamId}`)).map((row) => row.teamId))];
  if (teamIds.length === 0) return { allowed: false, isPlayer: false };

  const { data: memberships, error: membershipError } = await db
    .from('team_members')
    .select('team_id')
    .eq('user_id', actorUserId)
    .eq('is_active', true)
    .in('team_id', teamIds)
    .limit(1);
  if (membershipError) fail('team membership lookup', membershipError);
  return { allowed: ((memberships ?? []) as unknown[]).length > 0, isPlayer: false };
}
