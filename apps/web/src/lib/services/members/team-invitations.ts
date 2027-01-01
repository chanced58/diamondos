import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  Feature,
  invitationIdInputSchema,
  inviteParentInputSchema,
  invitePlayerInputSchema,
  inviteStaffInputSchema,
  type InviteResult,
  type MemberWriteResponse,
} from '@baseball/shared';
import { addToTeamChannels } from '@/lib/team-channels';
import { resolveAppOrigin } from '@/lib/auth/app-url';
import { invalidInput, serviceError, serviceOk, type ServiceResult } from '../result';
import { authorizeMemberManager, refuseLeadershipChange } from './authorize';
import { isStaffLimitError, refuseStaffOverLimit, staffLimitRefusal } from './staff-limit';
import { requireTeamFeature } from '../plan-gate';

/**
 * A team's invitations (the roster's Invite staff and Invite parent forms and
 * the team admin Users page), shared by the web actions and the mobile
 * `/api/m/v1/teams/:teamId/members` routes. Member managers only
 * (`authorizeMemberManager`).
 *
 * Accepting an invitation goes by the `team_invitations` row alone (see
 * lib/auth/process-invite.ts), so every new-account invitation is saved
 * before its email goes out and put back if the email fails. An invitation
 * never changes the role of someone already active on the team, and only
 * head coaches, athletic directors and platform admins invite, resend or
 * cancel those two roles, or replace an open invitation for one
 * (`refuseLeadershipChange`, `refuseInvitationOverwrite`).
 */

/** Stands in for the email of someone recorded without one. */
const PLACEHOLDER_DOMAIN = '@placeholder.internal';

type InvitationRow = {
  team_id: string;
  email: string;
  role: string;
  first_name: string | null;
  last_name: string | null;
  phone: string | null;
  jersey_number?: number | null;
  player_ids?: string[] | null;
  invited_by: string;
};

function failed<T>(action: string, teamId: string, actorUserId: string, error: unknown): ServiceResult<T> {
  console.error(`[invitations] ${action} failed team=${teamId} actor=${actorUserId}:`, error);
  return serviceError('failed', 'Something went wrong. Please try again.');
}

/** The invite link's query: team and role, plus the player ids older invitations read from it. */
function inviteRedirect(base: string, teamId: string, role: string, playerIds: string[]): string {
  const params = new URLSearchParams({ team: teamId, role });
  if (role === 'player' && playerIds[0]) params.set('player', playerIds[0]);
  if (role === 'parent' && playerIds.length > 0) params.set('players', playerIds.join(','));
  return `${base}/auth/callback?${params.toString()}`;
}

/**
 * Saves a pending invitation, then emails it. When the email fails, the row
 * is put back as it was (a new one removed), so no invitation waits on an
 * email that never went out.
 */
async function sendInvitation(
  db: SupabaseClient,
  actorUserId: string,
  row: InvitationRow,
): Promise<ServiceResult<null>> {
  const base = resolveAppOrigin();
  if (!base) return serviceError('unavailable', 'Invitations are unavailable: the site address is not configured.');

  const { data: previous, error: previousError } = await db
    .from('team_invitations')
    .select('id, first_name, last_name, phone, role, jersey_number, player_ids, invited_by, invited_at, status, accepted_at')
    .eq('team_id', row.team_id)
    .eq('email', row.email)
    .maybeSingle();
  if (previousError) return failed('sendInvitation', row.team_id, actorUserId, previousError);

  const { error: saveError } = await db
    .from('team_invitations')
    .upsert({ ...row, status: 'pending', invited_at: new Date().toISOString() }, { onConflict: 'team_id,email' });
  // The database refuses a staff seat past the Free limit (it took the last
  // one since `refuseStaffOverLimit` counted): nothing was saved or sent.
  if (saveError && isStaffLimitError(saveError)) return staffLimitRefusal();
  if (saveError) return failed('sendInvitation', row.team_id, actorUserId, saveError);

  const playerIds = row.player_ids ?? [];
  const { error: emailError } = await db.auth.admin.inviteUserByEmail(row.email, {
    data: { invited_to_team: row.team_id, invited_role: row.role },
    redirectTo: inviteRedirect(base, row.team_id, row.role, playerIds),
  });
  if (!emailError) return serviceOk(null);

  const { error: undoError } = previous
    ? await db
        .from('team_invitations')
        .update({
          first_name: previous.first_name,
          last_name: previous.last_name,
          phone: previous.phone,
          role: previous.role,
          jersey_number: previous.jersey_number,
          player_ids: previous.player_ids,
          invited_by: previous.invited_by,
          invited_at: previous.invited_at,
          status: previous.status,
          accepted_at: previous.accepted_at,
        })
        .eq('id', previous.id)
    : await db.from('team_invitations').delete().eq('team_id', row.team_id).eq('email', row.email);
  if (undoError) console.error(`[invitations] undo failed team=${row.team_id}:`, undoError);

  if (emailError.status === 429 || emailError.message.toLowerCase().includes('rate')) {
    return serviceError('unavailable', 'Email rate limit reached. Please wait a few minutes and try again.');
  }
  console.error(`[invitations] invite email failed team=${row.team_id} actor=${actorUserId}:`, emailError);
  return serviceError('failed', 'The invite email could not be sent. Please try again.');
}

/**
 * Saving an invitation replaces the one already open (pending or accepted) at
 * that address on the team, role and children included. So an invite for
 * `role` is refused over a pending invitation for another role (cancel that
 * one first), and, for an actor without `canManageLeadership`, over an open
 * head coach or athletic director invitation. Null when allowed.
 */
async function refuseInvitationOverwrite(
  db: SupabaseClient,
  actorUserId: string,
  teamId: string,
  email: string,
  role: string,
  canManageLeadership: boolean,
): Promise<ServiceResult<never> | null> {
  const { data: open, error } = await db
    .from('team_invitations')
    .select('role, status')
    .eq('team_id', teamId)
    .eq('email', email)
    .in('status', ['pending', 'accepted'])
    .maybeSingle();
  if (error) return failed('refuseInvitationOverwrite', teamId, actorUserId, error);
  if (open?.status === 'pending' && open.role !== role) {
    return serviceError('conflict', 'This address already has a pending invitation for another role. Cancel it first.');
  }
  return refuseLeadershipChange(canManageLeadership, open?.role as string | undefined);
}

/** The account with this email, if there is one (profiles first, then auth). */
async function findAccount(db: SupabaseClient, email: string): Promise<ServiceResult<{ id: string; firstName: string | null; lastName: string | null } | null>> {
  const { data: profile, error } = await db.from('user_profiles').select('id, first_name, last_name').eq('email', email).maybeSingle();
  if (error) return serviceError('failed', error.message);
  if (profile) return serviceOk({ id: profile.id as string, firstName: profile.first_name as string | null, lastName: profile.last_name as string | null });

  // user_profiles.email can be null — ask auth.users directly.
  const { data: authId, error: rpcError } = await db.rpc('find_auth_user_id_by_email', { p_email: email });
  if (rpcError) return serviceError('failed', rpcError.message);
  return serviceOk(authId ? { id: authId as string, firstName: null, lastName: null } : null);
}

/**
 * Adds an existing account to the team with `role`, unless they are already
 * active on it with another role (that is a role change, made on purpose).
 */
async function addExistingAccount(
  db: SupabaseClient,
  actorUserId: string,
  teamId: string,
  accountId: string,
  role: string,
  jerseyNumber: number | null,
): Promise<ServiceResult<null>> {
  const { data: current, error: currentError } = await db
    .from('team_members')
    .select('role, is_active')
    .eq('team_id', teamId)
    .eq('user_id', accountId)
    .maybeSingle();
  if (currentError) return failed('addExistingAccount', teamId, actorUserId, currentError);
  if (current?.is_active && current.role !== role) {
    return serviceError('conflict', 'They are already on this team with another role. Change their role instead.');
  }

  const membership: Record<string, unknown> = { team_id: teamId, user_id: accountId, role, is_active: true };
  if (jerseyNumber !== null) membership.jersey_number = jerseyNumber;
  const { error } = await db.from('team_members').upsert(membership, { onConflict: 'team_id,user_id' });
  if (error && isStaffLimitError(error)) return staffLimitRefusal();
  if (error) return failed('addExistingAccount', teamId, actorUserId, error);

  await addToTeamChannels(db, teamId, accountId);
  return serviceOk(null);
}

/** Records an invitation as accepted for someone added directly (it shows in the roster's history). */
async function recordAccepted(db: SupabaseClient, row: InvitationRow) {
  const { error } = await db
    .from('team_invitations')
    .upsert({ ...row, status: 'accepted', accepted_at: new Date().toISOString() }, { onConflict: 'team_id,email' });
  if (error) console.error(`[invitations] accepted record failed team=${row.team_id}:`, error);
}

/** Records someone without an email (the roster lists them by name). */
async function recordPlaceholder(db: SupabaseClient, actorUserId: string, row: Omit<InvitationRow, 'email'>): Promise<ServiceResult<InviteResult>> {
  const { error } = await db.from('team_invitations').insert({
    ...row,
    email: `noemail_${randomUUID()}${PLACEHOLDER_DOMAIN}`,
    status: 'pending',
  });
  if (error && isStaffLimitError(error)) return staffLimitRefusal();
  if (error) return failed('recordPlaceholder', row.team_id, actorUserId, error);
  return serviceOk({ outcome: 'added' });
}

export async function inviteStaff(db: SupabaseClient, actorUserId: string, rawInput: unknown): Promise<ServiceResult<InviteResult>> {
  const parsed = inviteStaffInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { teamId, email, role, firstName, lastName, phone, jerseyNumber } = parsed.data;

  const authorized = await authorizeMemberManager(db, actorUserId, teamId);
  if (!authorized.ok) return authorized;
  const refused = refuseLeadershipChange(authorized.data.canManageLeadership, role);
  if (refused) return refused;

  const row = { team_id: teamId, role, first_name: firstName, last_name: lastName, phone, jersey_number: jerseyNumber, invited_by: actorUserId };
  if (!email) {
    const overLimit = await refuseStaffOverLimit(db, teamId);
    if (overLimit) return overLimit;
    return recordPlaceholder(db, actorUserId, row);
  }
  const overwrite = await refuseInvitationOverwrite(db, actorUserId, teamId, email, role, authorized.data.canManageLeadership);
  if (overwrite) return overwrite;

  const account = await findAccount(db, email);
  if (!account.ok) return failed('inviteStaff', teamId, actorUserId, account.error);

  // Re-sending to an address with a pending staff invitation, or re-adding
  // someone already active as staff, takes no new seat.
  const overLimit = await refuseStaffOverLimit(db, teamId, { email, userId: account.data?.id ?? null });
  if (overLimit) return overLimit;

  if (account.data) {
    const { data: target, error: targetError } = await db
      .from('user_profiles')
      .select('is_platform_admin, email')
      .eq('id', account.data.id)
      .maybeSingle();
    if (targetError) return failed('inviteStaff', teamId, actorUserId, targetError);
    if (target?.is_platform_admin) return serviceError('conflict', 'Platform administrators cannot be added to a team.');

    const added = await addExistingAccount(db, actorUserId, teamId, account.data.id, role, jerseyNumber);
    if (!added.ok) return added;

    // Backfill email and a missing name on their profile.
    const updates: Record<string, string | null> = {};
    if (!target?.email) updates.email = email;
    if (!account.data.firstName && firstName) updates.first_name = firstName;
    if (!account.data.lastName && lastName) updates.last_name = lastName;
    if (Object.keys(updates).length > 0) {
      const { error } = await db.from('user_profiles').update(updates).eq('id', account.data.id);
      if (error) console.error(`[invitations] profile backfill failed team=${teamId}:`, error);
    }

    await recordAccepted(db, { ...row, email });
    return serviceOk({ outcome: 'added' });
  }

  const sent = await sendInvitation(db, actorUserId, { ...row, email });
  return sent.ok ? serviceOk({ outcome: 'invited' }) : sent;
}

export async function inviteParent(db: SupabaseClient, actorUserId: string, rawInput: unknown): Promise<ServiceResult<InviteResult>> {
  const parsed = inviteParentInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { teamId, email, firstName, lastName, phone } = parsed.data;
  const playerIds = [...new Set(parsed.data.playerIds)];

  const authorized = await authorizeMemberManager(db, actorUserId, teamId);
  if (!authorized.ok) return authorized;
  const planRefused = await requireTeamFeature(db, teamId, Feature.PARENT_ACCESS);
  if (planRefused) return planRefused;

  if (playerIds.length > 0) {
    const { data: players, error } = await db
      .from('players')
      .select('id')
      .eq('team_id', teamId)
      .eq('is_active', true)
      .in('id', playerIds);
    if (error) return failed('inviteParent', teamId, actorUserId, error);
    if ((players ?? []).length !== playerIds.length) return serviceError('invalid', 'Pick players from this team’s roster.');
  }

  const row = { team_id: teamId, role: 'parent', first_name: firstName, last_name: lastName, phone, player_ids: playerIds, invited_by: actorUserId };
  if (!email) return recordPlaceholder(db, actorUserId, row);
  const overwrite = await refuseInvitationOverwrite(db, actorUserId, teamId, email, 'parent', authorized.data.canManageLeadership);
  if (overwrite) return overwrite;

  const account = await findAccount(db, email);
  if (!account.ok) return failed('inviteParent', teamId, actorUserId, account.error);

  if (account.data) {
    const added = await addExistingAccount(db, actorUserId, teamId, account.data.id, 'parent', null);
    if (!added.ok) return added;

    const { error: linkError } = await db.from('parent_player_links').upsert(
      playerIds.map((playerId) => ({ parent_user_id: account.data!.id, player_id: playerId })),
      { onConflict: 'parent_user_id,player_id', ignoreDuplicates: true },
    );
    if (linkError) return failed('inviteParent', teamId, actorUserId, linkError);

    await recordAccepted(db, { ...row, email });
    return serviceOk({ outcome: 'added' });
  }

  const sent = await sendInvitation(db, actorUserId, { ...row, email });
  return sent.ok ? serviceOk({ outcome: 'invited' }) : sent;
}

/**
 * Invites a rostered player to the app at the email given (else the one on
 * their roster entry). An existing account is connected at once; a new
 * address gets an invitation that records the player, so accepting it claims
 * exactly them (whatever their roster email). Either way, any invitation still
 * waiting for them at another address is cancelled (`retirePlayerInvitations`).
 */
export async function invitePlayer(db: SupabaseClient, actorUserId: string, rawInput: unknown): Promise<ServiceResult<InviteResult>> {
  const parsed = invitePlayerInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { teamId, playerId } = parsed.data;

  const authorized = await authorizeMemberManager(db, actorUserId, teamId);
  if (!authorized.ok) return authorized;
  return invitePlayerToApp(db, actorUserId, teamId, playerId, parsed.data.email ?? null, authorized.data.canManageLeadership, parsed.data.playerAgeConfirmed);
}

// Roster birth dates are Postgres dates. Compare calendar dates, not elapsed
// milliseconds. Staff confirmation can fill a gap but never override a known DOB.
export function playerInvitationProblem(birthDate: string | null, confirmed = false, today = new Date()) {
  if (!birthDate) {
    return confirmed ? null : 'Confirm the player is at least 13 on their roster page before inviting them.';
  }
  const cutoff = String(today.getUTCFullYear() - 13) + today.toISOString().slice(4, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(birthDate) && birthDate <= cutoff
    ? null
    : 'Players under 13 cannot have accounts. Invite their parent or guardian instead.';
}

/**
 * `invitePlayer` once the caller has authorized the actor (the roster's Add
 * Player authorizes roster managers itself) and said whether they may manage
 * the leadership roles.
 */
export async function invitePlayerToApp(
  db: SupabaseClient,
  actorUserId: string,
  teamId: string,
  playerId: string,
  emailOverride: string | null,
  canManageLeadership: boolean,
  playerAgeConfirmed = false,
): Promise<ServiceResult<InviteResult>> {
  const { data: player, error } = await db
    .from('players')
    .select('id, first_name, last_name, email, user_id, date_of_birth')
    .eq('id', playerId)
    .eq('team_id', teamId)
    .maybeSingle();
  if (error) return failed('invitePlayer', teamId, actorUserId, error);
  if (!player) return serviceError('not_found', 'Player not found.');
  if (player.user_id) return serviceError('conflict', 'This player already has an account.');

  const email = emailOverride ?? ((player.email as string | null)?.trim().toLowerCase() || null);
  if (!email) return serviceError('invalid', 'Add an email to invite this player.');
  const ageProblem = playerInvitationProblem(player.date_of_birth, playerAgeConfirmed);
  if (ageProblem) return serviceError('invalid', ageProblem);
  const overwrite = await refuseInvitationOverwrite(db, actorUserId, teamId, email, 'player', canManageLeadership);
  if (overwrite) return overwrite;

  const account = await findAccount(db, email);
  if (!account.ok) return failed('invitePlayer', teamId, actorUserId, account.error);

  // This invitation (or connection) replaces any other still waiting for the
  // player, so a superseded address can never claim them.
  const retired = await retirePlayerInvitations(db, teamId, playerId, email);
  if (retired.error) return failed('invitePlayer', teamId, actorUserId, retired.error);

  if (account.data) {
    const added = await addExistingAccount(db, actorUserId, teamId, account.data.id, 'player', null);
    if (!added.ok) return added;
    const { error: claimError } = await db
      .from('players')
      .update({ user_id: account.data.id })
      .eq('id', playerId)
      .eq('team_id', teamId)
      .is('user_id', null);
    if (claimError) return failed('invitePlayer', teamId, actorUserId, claimError);
    return serviceOk({ outcome: 'added' });
  }

  const sent = await sendInvitation(db, actorUserId, {
    team_id: teamId,
    email,
    role: 'player',
    first_name: player.first_name as string,
    last_name: player.last_name as string,
    phone: null,
    player_ids: [playerId],
    invited_by: actorUserId,
  });
  return sent.ok ? serviceOk({ outcome: 'invited' }) : sent;
}

/**
 * Cancels every pending player invitation on the team that records `playerId`
 * and was sent to another address than `keepEmail` (all of them when it is
 * null): the player's email changed, or they were invited somewhere else, and
 * acceptance claims the player an invitation records (lib/auth/process-invite.ts),
 * so a superseded one left pending would hand the player to its old recipient.
 * A team's pending player invitations are at most one per rostered player,
 * so they are read whole and matched here. Invitation emails are stored
 * lowercased.
 */
export async function retirePlayerInvitations(
  db: SupabaseClient,
  teamId: string,
  playerId: string,
  keepEmail: string | null,
): Promise<{ error: unknown }> {
  const { data, error } = await db
    .from('team_invitations')
    .select('id, email, player_ids')
    .eq('team_id', teamId)
    .eq('role', 'player')
    .eq('status', 'pending');
  if (error) return { error };

  const keep = keepEmail?.trim().toLowerCase() ?? null;
  const superseded = ((data ?? []) as Array<{ id: string; email: string; player_ids: string[] | null }>)
    .filter((invitation) => (invitation.player_ids ?? []).includes(playerId) && invitation.email !== keep)
    .map((invitation) => invitation.id);
  if (superseded.length === 0) return { error: null };

  const { error: cancelError } = await db
    .from('team_invitations')
    .update({ status: 'cancelled' })
    .eq('team_id', teamId)
    .eq('status', 'pending')
    .in('id', superseded);
  return { error: cancelError ?? null };
}

/** Sends a pending invitation's email again, as recorded (its email, role and children). */
export async function resendInvitation(db: SupabaseClient, actorUserId: string, rawInput: unknown): Promise<ServiceResult<MemberWriteResponse>> {
  const parsed = invitationIdInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { teamId, invitationId } = parsed.data;

  const authorized = await authorizeMemberManager(db, actorUserId, teamId);
  if (!authorized.ok) return authorized;

  const { data: invitation, error } = await db
    .from('team_invitations')
    .select('team_id, email, role, first_name, last_name, phone, jersey_number, player_ids, invited_by, status')
    .eq('id', invitationId)
    .eq('team_id', teamId)
    .maybeSingle();
  if (error) return failed('resendInvitation', teamId, actorUserId, error);
  if (!invitation || invitation.status !== 'pending') return serviceError('not_found', 'Invitation not found.');
  const refused = refuseLeadershipChange(authorized.data.canManageLeadership, invitation.role as string);
  if (refused) return refused;
  if ((invitation.email as string).endsWith(PLACEHOLDER_DOMAIN)) {
    return serviceError('invalid', 'This person has no email to send an invite to.');
  }

  const recorded = invitation as InvitationRow & { status: string };
  if (recorded.role === 'player') {
    const ids = recorded.player_ids ?? [];
    if (ids.length !== 1) return serviceError('invalid', 'Invite this player from their roster page.');
    const { data: player, error: readError } = await db.from('players')
      .select('date_of_birth').eq('team_id', teamId).eq('id', ids[0]).maybeSingle();
    if (readError) return failed('resendInvitation', teamId, actorUserId, readError);
    if (!player) return serviceError('not_found', 'Player not found.');
    const ageProblem = playerInvitationProblem(player.date_of_birth);
    if (ageProblem) return serviceError('invalid', ageProblem);
  }
  const sent = await sendInvitation(db, actorUserId, {
    team_id: recorded.team_id,
    email: recorded.email,
    role: recorded.role,
    first_name: recorded.first_name,
    last_name: recorded.last_name,
    phone: recorded.phone,
    jersey_number: recorded.jersey_number ?? null,
    player_ids: recorded.player_ids ?? null,
    invited_by: recorded.invited_by ?? actorUserId,
  });
  return sent.ok ? serviceOk({ ok: true }) : sent;
}

export async function cancelInvitation(db: SupabaseClient, actorUserId: string, rawInput: unknown): Promise<ServiceResult<MemberWriteResponse>> {
  const parsed = invitationIdInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { teamId, invitationId } = parsed.data;

  const authorized = await authorizeMemberManager(db, actorUserId, teamId);
  if (!authorized.ok) return authorized;

  const { data: invitation, error: readError } = await db
    .from('team_invitations')
    .select('role')
    .eq('id', invitationId)
    .eq('team_id', teamId)
    .eq('status', 'pending')
    .maybeSingle();
  if (readError) return failed('cancelInvitation', teamId, actorUserId, readError);
  if (!invitation) return serviceError('not_found', 'Invitation not found.');
  const refused = refuseLeadershipChange(authorized.data.canManageLeadership, invitation.role as string);
  if (refused) return refused;

  const { data, error } = await db
    .from('team_invitations')
    .update({ status: 'cancelled' })
    .eq('id', invitationId)
    .eq('team_id', teamId)
    .eq('status', 'pending')
    .select('id');
  if (error) return failed('cancelInvitation', teamId, actorUserId, error);
  if ((data ?? []).length === 0) return serviceError('not_found', 'Invitation not found.');
  return serviceOk({ ok: true });
}
