import type { SupabaseClient, User } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/stateless-client';
import { addToTeamChannels } from '@/lib/team-channels';

export type InviteParams = {
  teamId: string | null;
  role: string | null;
  playerId: string | null;
  playersParam: string | null;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Resolves invite params from URL query first, then falls back to
 * user_metadata set when the invitation email was generated. Both are the
 * user's to edit, so they only say which invitation to look for:
 * `processInvite` takes the role and the rest from the invitation itself.
 */
export function resolveInviteParams(user: User | null, params: InviteParams): InviteParams {
  return {
    teamId:
      params.teamId ?? (user?.user_metadata?.invited_to_team as string | undefined) ?? null,
    role: params.role ?? (user?.user_metadata?.invited_role as string | undefined) ?? null,
    playerId:
      params.playerId ??
      (user?.user_metadata?.invited_player_id as string | undefined) ??
      null,
    playersParam: params.playersParam,
  };
}

/**
 * Accepts a pending team invitation for a freshly-signed-in user: upserts
 * team_members with the invitation's role, joins channels, marks the
 * invitation accepted, backfills profile name fields, and links players and
 * parents when present.
 *
 * Only a pending invitation for the user's own email on that team counts.
 * The team, role and player ids arrive in a URL, a request body or user
 * metadata, all of which the user controls, so none of them grants anything
 * alone: the role comes from the invitation, a player invitation claims the
 * player it records (older ones: the player whose roster email is the
 * user's), and a parent links only to the children the invitation records
 * (`player_ids`), among the team's active players. A player invitation whose
 * player another account holds, or that a later invitation for the same
 * player replaced, grants nothing and is cancelled (`recordedPlayerStanding`).
 *
 * Non-fatal — errors are logged and swallowed so auth still completes.
 * Self-healing logic in the app layout retries any missing links.
 */
export async function processInvite(user: User, params: InviteParams): Promise<void> {
  const { teamId, playerId, playersParam } = resolveInviteParams(user, params);
  if (!teamId || !UUID_RE.test(teamId) || !user.email) return;

  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceKey) return;

  try {
    const db: SupabaseClient = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      serviceKey,
      { auth: { persistSession: false, autoRefreshToken: false } },
    );
    await acceptInvitation(db, user, { teamId, playerId, playersParam });
  } catch (err) {
    console.error('[process-invite] failed:', err);
  }
}

/** The work of `processInvite`, with the client passed in (for tests). */
export async function acceptInvitation(
  db: SupabaseClient,
  user: User,
  { teamId, playerId, playersParam }: { teamId: string; playerId: string | null; playersParam: string | null },
): Promise<void> {
  const emailLower = (user.email ?? '').toLowerCase();
  if (!emailLower) return;

  const { data: invite, error: inviteError } = await db
    .from('team_invitations')
    .select('id, role, first_name, last_name, player_ids, invited_at')
    .eq('team_id', teamId)
    .eq('email', emailLower)
    .eq('status', 'pending')
    .maybeSingle();
  if (inviteError) {
    console.error(`[process-invite] invitation lookup failed team=${teamId} user=${user.id}:`, inviteError.message);
    return;
  }
  if (!invite) return;
  const role = invite.role as string;
  // A player invitation records the player the coach invited (connecting
  // them to any address). Older ones match the roster email instead.
  const recordedPlayer = role === 'player' ? ((invite.player_ids as string[] | null)?.[0] ?? null) : null;

  if (recordedPlayer) {
    const standing = await recordedPlayerStanding(db, user.id, teamId, invite as PendingInvite, recordedPlayer);
    if (standing === 'unknown') return;
    if (standing === 'superseded') {
      await retireInvitation(db, user.id, teamId, invite.id as string);
      return;
    }
  }

  const { error: memberError } = await db
    .from('team_members')
    .upsert({ team_id: teamId, user_id: user.id, role, is_active: true }, { onConflict: 'team_id,user_id' });
  if (memberError) {
    console.error('[process-invite] team_members upsert failed:', memberError.message);
    return;
  }

  await addToTeamChannels(db, teamId, user.id);

  const { data: profile } = await db
    .from('user_profiles')
    .select('first_name, last_name, email')
    .eq('id', user.id)
    .maybeSingle();
  const updates: Record<string, string> = {};
  if (!profile?.email && user.email) updates.email = user.email;
  if (!profile?.first_name && invite.first_name) updates.first_name = invite.first_name as string;
  if (!profile?.last_name && invite.last_name) updates.last_name = invite.last_name as string;
  if (Object.keys(updates).length > 0) {
    await db.from('user_profiles').update(updates).eq('id', user.id);
  }

  let linked = true;
  if (role === 'player') {
    linked = recordedPlayer
      ? await claimRecordedPlayer(db, user.id, teamId, recordedPlayer)
      : await claimPlayer(db, user.id, teamId, emailLower, playerId);
  }
  if (role === 'parent') {
    // The invitation records the children the coach chose. Only invitations
    // from before it did (player_ids null) fall back to the link's list.
    const recorded = invite.player_ids as string[] | null;
    const requested = recorded ?? (playersParam ? playersParam.split(',') : []);
    linked = await linkChildren(db, user.id, teamId, requested);
  }

  // Accepted only once the claim or links are in: a failure leaves the
  // invitation pending, so the next sign-in retries (every write above is
  // safe to repeat).
  if (!linked) return;
  const { error: acceptError } = await db
    .from('team_invitations')
    .update({ status: 'accepted', accepted_at: new Date().toISOString() })
    .eq('id', invite.id);
  if (acceptError) {
    console.error(`[process-invite] invitation accept failed team=${teamId} user=${user.id}:`, acceptError.message);
  }
}

type PendingInvite = { id: string; invited_at: string | null };

/**
 * Whether a player invitation may still claim the player it records:
 * `superseded` when another account already holds them, or when a later
 * pending player invitation on the team records them at another address (the
 * coach corrected the email or invited them elsewhere; current writes cancel
 * the earlier one, see `retirePlayerInvitations`, so this guards invitations
 * from before that). `unknown` when a read failed, so the next sign-in retries.
 *
 * The roster email is deliberately not compared with the invitation's: a
 * coach may invite a player at an address other than their roster email (the
 * team admin Users page's Connect account, the mobile Invite to the app), and
 * an edit that changes the roster email cancels the old invitations itself.
 */
async function recordedPlayerStanding(
  db: SupabaseClient,
  userId: string,
  teamId: string,
  invite: PendingInvite,
  playerId: string,
): Promise<'ok' | 'superseded' | 'unknown'> {
  const { data: player, error: playerError } = await db
    .from('players')
    .select('id, user_id')
    .eq('id', playerId)
    .eq('team_id', teamId)
    .maybeSingle();
  if (playerError) {
    console.error(`[process-invite] recorded player lookup failed team=${teamId} user=${userId}:`, playerError.message);
    return 'unknown';
  }
  const holder = (player as { user_id: string | null } | null)?.user_id ?? null;
  if (holder && holder !== userId) return 'superseded';

  const { data: others, error: othersError } = await db
    .from('team_invitations')
    .select('id, player_ids, invited_at')
    .eq('team_id', teamId)
    .eq('role', 'player')
    .eq('status', 'pending')
    .neq('id', invite.id);
  if (othersError) {
    console.error(`[process-invite] player invitations lookup failed team=${teamId} user=${userId}:`, othersError.message);
    return 'unknown';
  }
  const sentAt = invite.invited_at ? Date.parse(invite.invited_at) : Number.NEGATIVE_INFINITY;
  const newer = ((others ?? []) as Array<{ player_ids: string[] | null; invited_at: string | null }>).some(
    (other) => (other.player_ids ?? []).includes(playerId) && other.invited_at !== null && Date.parse(other.invited_at) > sentAt,
  );
  return newer ? 'superseded' : 'ok';
}

/**
 * Cancels a superseded invitation, so neither this sign-in nor membership
 * self-heal (which rebuilds a membership from any pending invitation) adds
 * its recipient to the team.
 */
async function retireInvitation(db: SupabaseClient, userId: string, teamId: string, invitationId: string): Promise<void> {
  console.warn(`[process-invite] superseded player invitation cancelled team=${teamId} user=${userId} invitation=${invitationId}`);
  const { error } = await db
    .from('team_invitations')
    .update({ status: 'cancelled' })
    .eq('id', invitationId)
    .eq('status', 'pending');
  if (error) console.error(`[process-invite] superseded invitation cancel failed team=${teamId} user=${userId}:`, error.message);
}

/**
 * Links the player the invitation records to the new account, when they are
 * still on the team and unclaimed. False only when the write failed, so it
 * can be retried.
 */
async function claimRecordedPlayer(db: SupabaseClient, userId: string, teamId: string, playerId: string): Promise<boolean> {
  const { error } = await db
    .from('players')
    .update({ user_id: userId })
    .eq('id', playerId)
    .eq('team_id', teamId)
    .is('user_id', null);
  if (error) {
    console.error(`[process-invite] recorded player claim failed team=${teamId} user=${userId}:`, error.message);
    return false;
  }
  return true;
}

/**
 * Links the one player row the coach added with this email (add player stores
 * it lowercased) to the new account, when it isn't claimed yet: the player the
 * link names, or the only such player when it names none. A malformed id, or
 * several players sharing the email (siblings under a parent's address),
 * claims nothing. False only when a read or write failed, so it can be retried.
 */
async function claimPlayer(
  db: SupabaseClient,
  userId: string,
  teamId: string,
  emailLower: string,
  playerId: string | null,
): Promise<boolean> {
  if (playerId !== null && !UUID_RE.test(playerId)) return true;

  const { data: matches, error: lookupError } = await db
    .from('players')
    .select('id')
    .eq('team_id', teamId)
    .eq('email', emailLower)
    .is('user_id', null);
  if (lookupError) {
    console.error(`[process-invite] player lookup failed team=${teamId} user=${userId}:`, lookupError.message);
    return false;
  }
  const ids = ((matches ?? []) as Array<{ id: string }>).map((p) => p.id);
  const claimId = playerId ?? (ids.length === 1 ? ids[0] : null);
  if (!claimId || !ids.includes(claimId)) return true;

  const { error } = await db
    .from('players')
    .update({ user_id: userId })
    .eq('id', claimId)
    .eq('team_id', teamId)
    .is('user_id', null);
  if (error) {
    console.error(`[process-invite] player claim failed team=${teamId} user=${userId}:`, error.message);
    return false;
  }
  return true;
}

/**
 * Links a parent to the requested children that are active players on the
 * invited team. False only when a read or write failed, so it can be retried.
 */
async function linkChildren(db: SupabaseClient, userId: string, teamId: string, playerIds: readonly string[]): Promise<boolean> {
  const requested = [...new Set(playerIds.filter((id) => UUID_RE.test(id)))];
  if (requested.length === 0) return true;

  const { data: players, error } = await db
    .from('players')
    .select('id')
    .eq('team_id', teamId)
    .eq('is_active', true)
    .in('id', requested);
  if (error) {
    console.error(`[process-invite] child lookup failed team=${teamId} user=${userId}:`, error.message);
    return false;
  }
  const rows = ((players ?? []) as Array<{ id: string }>).map((p) => ({ parent_user_id: userId, player_id: p.id }));
  if (rows.length === 0) return true;
  const { error: linkError } = await db
    .from('parent_player_links')
    .upsert(rows, { onConflict: 'parent_user_id,player_id', ignoreDuplicates: true });
  if (linkError) {
    console.error(`[process-invite] parent links failed team=${teamId} user=${userId}:`, linkError.message);
    return false;
  }
  return true;
}
