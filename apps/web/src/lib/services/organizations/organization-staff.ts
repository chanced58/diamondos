import type { SupabaseClient } from '@supabase/supabase-js';
import { addOrganizationAdminInputSchema, removeOrganizationAdminInputSchema } from '@baseball/shared';
import { resolveAppOrigin } from '@/lib/auth/app-url';
import { authorizeOrganizationAdmin } from './authorize';
import { invalidInput, serviceError, serviceOk, type ServiceResult } from '../result';

/**
 * An organization's admins (`organization_staff`), managed by its own admins.
 * Their admin seats in the organization's leagues are written by database
 * triggers (sync_organization_league_staff), never here. Removing an admin
 * deactivates the seat, so adding them again reactivates it; the
 * `guard_last_organization_admin` trigger keeps at least one active admin.
 */

const LAST_ADMIN_HINT = 'last_organization_admin';
const ALREADY_ADMIN = 'They are already an organization admin.';

function failed<T>(action: string, organizationId: string, actorUserId: string, error: unknown): ServiceResult<T> {
  console.error(`[organizations] ${action} failed organization=${organizationId} actor=${actorUserId}:`, error);
  return serviceError('failed', 'Something went wrong. Please try again.');
}

export interface PersonToSeat {
  email: string;
  firstName?: string;
  lastName?: string;
}

/** Who is seating the person, for logs (never the person's email). */
export interface SeatingContext {
  action: string;
  organizationId: string;
  actorUserId: string;
}

/**
 * The account for `email`: an existing `user_profiles` row, else an auth
 * account with that email (`find_auth_user_id_by_email`: the profile email is
 * written once and can go stale after an email change), else a new one
 * invited by email (with its profile written), as the platform league-create
 * action does. `invited` says which. Failures are logged with `context`'s ids.
 */
export async function resolveOrInviteUser(
  db: SupabaseClient,
  person: PersonToSeat,
  context: SeatingContext,
): Promise<ServiceResult<{ userId: string; invited: boolean }>> {
  const logPrefix = `[organizations] ${context.action} failed organization=${context.organizationId} actor=${context.actorUserId}`;
  const email = person.email.trim().toLowerCase();
  const { data: existing, error: profileReadError } = await db.from('user_profiles').select('id').eq('email', email).maybeSingle();
  if (profileReadError) {
    console.error(`${logPrefix} step=profile-lookup:`, profileReadError);
    return serviceError('failed', 'Something went wrong. Please try again.');
  }
  if (existing) return serviceOk({ userId: (existing as { id: string }).id, invited: false });

  const { data: authUserId, error: authLookupError } = await db.rpc('find_auth_user_id_by_email', { p_email: email });
  if (authLookupError) {
    console.error(`${logPrefix} step=auth-lookup:`, authLookupError);
    return serviceError('failed', 'Something went wrong. Please try again.');
  }
  if (typeof authUserId === 'string' && authUserId) return serviceOk({ userId: authUserId, invited: false });

  const appOrigin = resolveAppOrigin();
  if (!appOrigin) return serviceError('unavailable', 'Invitations are unavailable: the site address is not configured.');

  const firstName = person.firstName?.trim() || null;
  const lastName = person.lastName?.trim() || null;
  const { data: inviteData, error: inviteError } = await db.auth.admin.inviteUserByEmail(email, {
    redirectTo: `${appOrigin}/auth/callback`,
    data: { first_name: firstName ?? '', last_name: lastName ?? '' },
  });
  const invitedUserId = inviteData?.user?.id;
  if (inviteError || !invitedUserId) {
    console.error(`${logPrefix} step=invite:`, inviteError);
    return serviceError('failed', 'The invite email could not be sent. Please try again.');
  }

  const { error: upsertError } = await db
    .from('user_profiles')
    .upsert({ id: invitedUserId, email, first_name: firstName, last_name: lastName });
  if (upsertError) {
    console.error(`${logPrefix} step=profile-write user=${invitedUserId}:`, upsertError);
    return serviceError('failed', 'Something went wrong. Please try again.');
  }
  return serviceOk({ userId: invitedUserId, invited: true });
}

export async function addOrganizationAdmin(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<{ staffId: string; invited: boolean }>> {
  const parsed = addOrganizationAdminInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { organizationId, email, firstName, lastName } = parsed.data;

  const access = await authorizeOrganizationAdmin(db, actorUserId, organizationId);
  if (!access.ok) return access;

  const person = await resolveOrInviteUser(
    db,
    { email, firstName, lastName },
    { action: 'addOrganizationAdmin', organizationId, actorUserId },
  );
  if (!person.ok) return person;
  const { userId, invited } = person.data;

  const { data: seat, error: seatError } = await db
    .from('organization_staff')
    .select('id, is_active')
    .eq('organization_id', organizationId)
    .eq('user_id', userId)
    .maybeSingle();
  if (seatError) return failed('addOrganizationAdmin', organizationId, actorUserId, seatError);

  const existing = seat as { id: string; is_active: boolean } | null;
  if (existing?.is_active) return serviceError('conflict', ALREADY_ADMIN);
  if (existing) {
    const { error: reactivateError } = await db.from('organization_staff').update({ is_active: true }).eq('id', existing.id);
    if (reactivateError) return failed('addOrganizationAdmin', organizationId, actorUserId, reactivateError);
    return serviceOk({ staffId: existing.id, invited });
  }

  const { data: inserted, error: insertError } = await db
    .from('organization_staff')
    .insert({ organization_id: organizationId, user_id: userId, is_active: true })
    .select('id')
    .single();
  if (insertError || !inserted) {
    if ((insertError as { code?: string } | null)?.code === '23505') return serviceError('conflict', ALREADY_ADMIN);
    return failed('addOrganizationAdmin', organizationId, actorUserId, insertError);
  }
  return serviceOk({ staffId: (inserted as { id: string }).id, invited });
}

export async function removeOrganizationAdmin(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<{ staffId: string }>> {
  const parsed = removeOrganizationAdminInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { organizationId, staffId } = parsed.data;

  const access = await authorizeOrganizationAdmin(db, actorUserId, organizationId);
  if (!access.ok) return access;

  const { data: seat, error: seatError } = await db
    .from('organization_staff')
    .select('id, user_id')
    .eq('id', staffId)
    .eq('organization_id', organizationId)
    .eq('is_active', true)
    .maybeSingle();
  if (seatError) return failed('removeOrganizationAdmin', organizationId, actorUserId, seatError);
  if (!seat) return serviceError('not_found', 'Admin not found.');
  if ((seat as { user_id: string }).user_id === actorUserId) return serviceError('forbidden', 'You can’t remove yourself.');

  const { error } = await db
    .from('organization_staff')
    .update({ is_active: false })
    .eq('id', staffId)
    .eq('organization_id', organizationId);
  if (error) {
    // guard_last_organization_admin: the other admins left in the meantime.
    if ((error as { hint?: string }).hint === LAST_ADMIN_HINT) {
      return serviceError('conflict', (error as { message?: string }).message ?? 'An organization must keep at least one admin.');
    }
    return failed('removeOrganizationAdmin', organizationId, actorUserId, error);
  }
  return serviceOk({ staffId });
}
