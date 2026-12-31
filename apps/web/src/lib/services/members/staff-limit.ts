import type { SupabaseClient } from '@supabase/supabase-js';
import { STAFF_LIMIT, Feature, UserRole } from '@baseball/shared';
import { loadTeamFeatures } from '@/lib/features/effective-features';
import { serviceError, type ServiceResult } from '../result';

/**
 * The coaching staff limit of a team without `unlimited_staff` (Free and
 * Starter: `STAFF_LIMIT`). Staff are every role but player and parent: the
 * team's active members in those roles plus its pending invitations in them.
 * Invitations are counted when sent, so accepting one is never re-checked,
 * and existing staff over the limit are never removed.
 *
 * A staff member recorded by name (no email, `recordPlaceholder`) is a pending
 * invitation at a placeholder address: it shows on the roster as staff, so it
 * holds a seat like any other pending invitation, and recording one is
 * checked too.
 *
 * The database holds the same rule (`20261223000002_staff_seat_limit.sql`,
 * its message in `20270103000001_four_plan_matrix.sql`):
 * triggers on `team_members` and `team_invitations` recount under a per-team
 * lock and refuse a write that would take a seat past the limit with HINT
 * `staff_limit_reached`, so two adds racing for the last seat can't both
 * land. `refuseStaffOverLimit` is the fast path that answers before any work;
 * every seat-taking write also maps the HINT (`isStaffLimitError`).
 */

export const STAFF_LIMIT_MESSAGE = `Teams on this plan can have up to ${STAFF_LIMIT} coaching staff. Upgrade the team's plan to add more.`;

/** HINT of the database's refusal (`private.refuse_staff_seat_over_limit`). */
export const STAFF_LIMIT_HINT = 'staff_limit_reached';

/** Whether a write's error is the database refusing a seat past the limit. */
export function isStaffLimitError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { hint?: unknown }).hint === STAFF_LIMIT_HINT;
}

/** The `conflict` a seat refused at the limit answers with. */
export function staffLimitRefusal(): ServiceResult<never> {
  return serviceError('conflict', STAFF_LIMIT_MESSAGE);
}

const NON_STAFF_ROLES: readonly string[] = [UserRole.PLAYER, UserRole.PARENT];

export function isStaffRole(role: string | null | undefined): boolean {
  return typeof role === 'string' && !NON_STAFF_ROLES.includes(role);
}

/**
 * The seat a write would fill when it is already counted: an invitation
 * re-sent to an address with a pending staff invitation, or an account that
 * is already active staff on the team. Such a write takes no new seat.
 */
export interface ExistingStaffSeat {
  email?: string | null;
  userId?: string | null;
}

/**
 * Null when the team may add one more staff member (its plan has
 * `unlimited_staff`, it has fewer than `STAFF_LIMIT`, or `existing`
 * already holds a seat), else a `conflict` naming the limit. A failed count
 * answers `failed`, so nothing is added on a guess.
 */
export async function refuseStaffOverLimit(
  db: SupabaseClient,
  teamId: string,
  existing: ExistingStaffSeat = {},
): Promise<ServiceResult<never> | null> {
  const features = await loadTeamFeatures(db, teamId);
  if (features.has(Feature.UNLIMITED_STAFF)) return null;

  const [membersResult, invitationsResult] = await Promise.all([
    db.from('team_members').select('user_id, role').eq('team_id', teamId).eq('is_active', true),
    db.from('team_invitations').select('email, role').eq('team_id', teamId).eq('status', 'pending'),
  ]);
  if (membersResult.error || invitationsResult.error) {
    console.error(`[staff-limit] count failed team=${teamId}:`, membersResult.error ?? invitationsResult.error);
    return serviceError('failed', 'Something went wrong. Please try again.');
  }

  const staffUserIds = ((membersResult.data ?? []) as Array<{ user_id: string; role: string }>)
    .filter((m) => isStaffRole(m.role))
    .map((m) => m.user_id);
  const pendingEmails = ((invitationsResult.data ?? []) as Array<{ email: string; role: string }>)
    .filter((i) => isStaffRole(i.role))
    .map((i) => i.email.toLowerCase());

  const email = existing.email?.toLowerCase() ?? null;
  if (existing.userId && staffUserIds.includes(existing.userId)) return null;
  if (email && pendingEmails.includes(email)) return null;

  // A member who still has a pending invitation (self-heal can make one from
  // it) is one person, not two.
  let memberEmails = new Set<string>();
  if (staffUserIds.length > 0 && pendingEmails.length > 0) {
    const { data: profiles, error } = await db.from('user_profiles').select('email').in('id', staffUserIds);
    if (error) {
      console.error(`[staff-limit] profile read failed team=${teamId}:`, error);
      return serviceError('failed', 'Something went wrong. Please try again.');
    }
    memberEmails = new Set(
      ((profiles ?? []) as Array<{ email: string | null }>).flatMap((p) => (p.email ? [p.email.toLowerCase()] : [])),
    );
  }
  const staffCount = staffUserIds.length + pendingEmails.filter((e) => !memberEmails.has(e)).length;

  return staffCount < STAFF_LIMIT ? null : staffLimitRefusal();
}
