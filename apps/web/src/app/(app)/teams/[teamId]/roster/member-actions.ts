'use server';

import { createClient } from '@/lib/supabase/stateless-client';
import { isHeadCoachOrAdRole, isTeamRole } from '@baseball/shared';
import { createServerClient } from '@/lib/supabase/server';
import { cancelTeamInvitationsForUser } from '@/lib/membership-self-heal';
import { refuseNewParentRole } from '@/lib/services/members/parent-access';
import { STAFF_LIMIT_MESSAGE, isStaffLimitError, isStaffRole, refuseStaffOverLimit } from '@/lib/services/members/staff-limit';

function serviceClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  );
}

async function getCallerRole(teamId: string): Promise<string | null> {
  const auth = createServerClient();
  const { data: { user } } = await auth.auth.getUser();
  if (!user) return null;
  const db = serviceClient();

  // Platform admins can manage all teams without a team_members row
  const { data: profile } = await db
    .from('user_profiles')
    .select('is_platform_admin')
    .eq('id', user.id)
    .maybeSingle();
  if (profile?.is_platform_admin) return 'head_coach';

  const { data } = await db
    .from('team_members')
    .select('role')
    .eq('team_id', teamId)
    .eq('user_id', user.id)
    .eq('is_active', true)
    .maybeSingle();
  return data?.role ?? null;
}

const CAN_MANAGE = ['head_coach', 'assistant_coach', 'athletic_director'];

// Only head coaches, athletic directors and platform admins (who read as
// head_coach above) change, remove, grant or invite those two roles.
const LEADERSHIP_REFUSAL = 'Only head coaches and athletic directors can manage the head coach and athletic director roles.';

function mayTouchRoles(callerRole: string, ...roles: Array<string | null | undefined>): boolean {
  return isHeadCoachOrAdRole(callerRole) || !roles.some((role) => isHeadCoachOrAdRole(role));
}

// Writes by a caller who can't manage those roles also skip leadership rows,
// in case a role changed after it was checked.
const NOT_LEADERSHIP = '(head_coach,athletic_director)';

/**
 * The role of a team member or invitation on the team, `{ role: null }` when
 * there's none, or null when the read failed (the caller then refuses).
 */
async function currentRole(
  db: ReturnType<typeof serviceClient>,
  table: 'team_members' | 'team_invitations',
  teamId: string,
  id: string,
): Promise<{ role: string | null } | null> {
  const { data, error } = await db.from(table).select('role').eq('id', id).eq('team_id', teamId).maybeSingle();
  if (error) {
    console.error(`[member-actions] ${table} role lookup failed team=${teamId} id=${id}:`, error);
    return null;
  }
  return { role: (data?.role as string | undefined) ?? null };
}

const LOOKUP_FAILED = 'Something went wrong. Please try again.';

async function isMemberOfTeam(
  db: ReturnType<typeof serviceClient>,
  teamId: string,
  memberId: string,
  userId: string,
): Promise<boolean> {
  const { data } = await db
    .from('team_members')
    .select('id')
    .eq('id', memberId)
    .eq('team_id', teamId)
    .eq('user_id', userId)
    .eq('is_active', true)
    .maybeSingle();
  return data !== null;
}

// ── Remove a confirmed team member (team_members row) ───────────────────────

export async function removeMemberAction(
  teamId: string,
  memberId: string,
): Promise<string | null> {
  const role = await getCallerRole(teamId);
  if (!role || !CAN_MANAGE.includes(role)) return 'Not authorized.';

  const db = serviceClient();
  const current = await currentRole(db, 'team_members', teamId, memberId);
  if (!current) return LOOKUP_FAILED;
  if (!mayTouchRoles(role, current.role)) return LEADERSHIP_REFUSAL;
  let removal = db.from('team_members').delete().eq('id', memberId).eq('team_id', teamId);
  if (!isHeadCoachOrAdRole(role)) removal = removal.not('role', 'in', NOT_LEADERSHIP);
  const { data: removed, error } = await removal.select('user_id');
  if (error) return error.message;

  for (const row of (removed ?? []) as Array<{ user_id: string }>) {
    await cancelTeamInvitationsForUser(db, teamId, row.user_id);
  }
  return null;
}

// ── Remove a pending invitation (team_invitations row) ──────────────────────

export async function removeInvitationAction(
  teamId: string,
  invitationId: string,
): Promise<string | null> {
  const role = await getCallerRole(teamId);
  if (!role || !CAN_MANAGE.includes(role)) return 'Not authorized.';

  const db = serviceClient();
  const current = await currentRole(db, 'team_invitations', teamId, invitationId);
  if (!current) return LOOKUP_FAILED;
  if (!mayTouchRoles(role, current.role)) return LEADERSHIP_REFUSAL;
  let removal = db.from('team_invitations').delete().eq('id', invitationId).eq('team_id', teamId);
  if (!isHeadCoachOrAdRole(role)) removal = removal.not('role', 'in', NOT_LEADERSHIP);
  const { error } = await removal;
  return error ? error.message : null;
}

// ── Edit a confirmed staff member ────────────────────────────────────────────

export async function updateStaffMemberAction(
  teamId: string,
  memberId: string,  // team_members.id
  userId: string,    // user_profiles.id
  data: { firstName: string; lastName: string; email: string; phone: string; role: string; jerseyNumber: number | null },
): Promise<string | null> {
  const callerRole = await getCallerRole(teamId);
  if (!callerRole || !CAN_MANAGE.includes(callerRole)) return 'Not authorized.';
  if (!isTeamRole(data.role)) return 'Invalid role.';

  const db = serviceClient();
  const current = await currentRole(db, 'team_members', teamId, memberId);
  if (!current) return LOOKUP_FAILED;
  if (!mayTouchRoles(callerRole, current.role, data.role)) return LEADERSHIP_REFUSAL;
  const noParentAccess = await refuseNewParentRole(db, teamId, current.role, data.role);
  if (noParentAccess && !noParentAccess.ok) return noParentAccess.error;
  // A player or parent made staff takes a seat under the plan's staff limit.
  if (current.role !== null && !isStaffRole(current.role) && isStaffRole(data.role)) {
    const overLimit = await refuseStaffOverLimit(db, teamId);
    if (overLimit && !overLimit.ok) return overLimit.error;
  }

  // Update role and jersey_number in team_members. Scoping to this team and
  // user also proves userId belongs to the team before its profile is edited.
  let memberUpdate = db
    .from('team_members')
    .update({ role: data.role, jersey_number: data.jerseyNumber })
    .eq('id', memberId)
    .eq('team_id', teamId)
    .eq('user_id', userId)
    .eq('is_active', true);
  if (!isHeadCoachOrAdRole(callerRole)) memberUpdate = memberUpdate.not('role', 'in', NOT_LEADERSHIP);
  const { data: updatedMembers, error: roleErr } = await memberUpdate.select('id');
  // The database refuses a seat past the Free limit taken since the count above.
  if (roleErr && isStaffLimitError(roleErr)) return STAFF_LIMIT_MESSAGE;
  if (roleErr) return roleErr.message;
  if (!updatedMembers?.length) return 'Member not found on this team.';

  // Update profile fields
  const profileUpdate: Record<string, string | null> = {
    first_name: data.firstName || null,
    last_name: data.lastName || null,
    phone: data.phone || null,
  };
  if (data.email) profileUpdate.email = data.email.toLowerCase().trim();

  const { error: profileErr } = await db
    .from('user_profiles')
    .update(profileUpdate)
    .eq('id', userId);
  return profileErr ? profileErr.message : null;
}

// ── Edit a confirmed parent ──────────────────────────────────────────────────

export async function updateParentMemberAction(
  teamId: string,
  memberId: string,
  userId: string,
  data: { firstName: string; lastName: string; email: string; phone: string },
): Promise<string | null> {
  const callerRole = await getCallerRole(teamId);
  if (!callerRole || !CAN_MANAGE.includes(callerRole)) return 'Not authorized.';

  const db = serviceClient();
  if (!(await isMemberOfTeam(db, teamId, memberId, userId))) {
    return 'Member not found on this team.';
  }

  const profileUpdate: Record<string, string | null> = {
    first_name: data.firstName || null,
    last_name: data.lastName || null,
    phone: data.phone || null,
  };
  if (data.email) profileUpdate.email = data.email.toLowerCase().trim();

  const { error } = await db.from('user_profiles').update(profileUpdate).eq('id', userId);
  return error ? error.message : null;
}

// ── Edit a pending invitation ────────────────────────────────────────────────

export async function updateInvitationAction(
  teamId: string,
  invitationId: string,
  data: { firstName: string; lastName: string; phone: string; role?: string; jerseyNumber?: number | null },
): Promise<string | null> {
  const callerRole = await getCallerRole(teamId);
  if (!callerRole || !CAN_MANAGE.includes(callerRole)) return 'Not authorized.';
  if (data.role && !isTeamRole(data.role)) return 'Invalid role.';

  const db = serviceClient();
  const current = await currentRole(db, 'team_invitations', teamId, invitationId);
  if (!current) return LOOKUP_FAILED;
  if (!mayTouchRoles(callerRole, current.role, data.role)) return LEADERSHIP_REFUSAL;
  const noParentAccess = await refuseNewParentRole(db, teamId, current.role, data.role);
  if (noParentAccess && !noParentAccess.ok) return noParentAccess.error;
  // A parent or player invitation turned into a staff one takes a seat.
  if (data.role && current.role !== null && !isStaffRole(current.role) && isStaffRole(data.role)) {
    const overLimit = await refuseStaffOverLimit(db, teamId);
    if (overLimit && !overLimit.ok) return overLimit.error;
  }
  const update: Record<string, string | number | null> = {
    first_name: data.firstName || null,
    last_name: data.lastName || null,
    phone: data.phone || null,
  };
  if (data.role) update.role = data.role;
  if (data.jerseyNumber !== undefined) update.jersey_number = data.jerseyNumber;

  let invitationUpdate = db.from('team_invitations').update(update).eq('id', invitationId).eq('team_id', teamId);
  if (!isHeadCoachOrAdRole(callerRole)) invitationUpdate = invitationUpdate.not('role', 'in', NOT_LEADERSHIP);
  const { error } = await invitationUpdate;
  if (error && isStaffLimitError(error)) return STAFF_LIMIT_MESSAGE;
  return error ? error.message : null;
}
