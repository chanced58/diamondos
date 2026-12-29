import type { SupabaseClient } from '@supabase/supabase-js';
import { createOrganizationInputSchema, moveLeagueInputSchema } from '@baseball/shared';
import { authorizePlatformAdmin } from './authorize';
import { resolveOrInviteUser } from './organization-staff';
import { invalidInput, serviceError, serviceOk, type ServiceResult } from '../result';
import { concurrentWriteRefusal } from '../write-conflict';

/**
 * What InningLink (platform admins) does with organizations: create one with
 * its first admin, list them, and move leagues between them. Moving a league
 * runs the organization's admin-seat sync in the database; one whose only
 * admins came from its organization can't move.
 */

const LAST_LEAGUE_ADMIN_HINT = 'last_league_admin';
const GAMES_ON_ORGANIZATION_FIELDS_HINT = 'league_has_games_on_organization_fields';
const LEAGUE_NOT_FOUND_HINT = 'league_not_found';
const ORGANIZATION_NOT_FOUND_HINT = 'organization_not_found';

/** Logs `[organizations] <action> failed <ids> actor=<id>`; `subject` names the ids (`organization=new` before one exists). */
function failed<T>(action: string, subject: string, actorUserId: string, error: unknown): ServiceResult<T> {
  const ids = subject ? ` ${subject}` : '';
  console.error(`[organizations] ${action} failed${ids} actor=${actorUserId}:`, error);
  return serviceError('failed', 'Something went wrong. Please try again.');
}

function hintOf(error: unknown): string | undefined {
  return (error as { hint?: string } | null)?.hint;
}

async function deleteOrganization(db: SupabaseClient, organizationId: string): Promise<void> {
  const { error } = await db.from('organizations').delete().eq('id', organizationId);
  if (error) console.error(`[organizations] cleanup failed organization=${organizationId}:`, error);
}

export async function createOrganization(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<{ organizationId: string; slug: string }>> {
  const parsed = createOrganizationInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { name, stateCode, adminEmail, adminFirstName, adminLastName } = parsed.data;

  const access = await authorizePlatformAdmin(db, actorUserId);
  if (!access.ok) return access;

  // No slug: trg_set_organization_slug makes one from the name.
  const { data: organization, error: insertError } = await db
    .from('organizations')
    .insert({ name, state_code: stateCode ? stateCode.toUpperCase() : null, created_by: actorUserId })
    .select('id, slug')
    .single();
  if (insertError || !organization) return failed('createOrganization', 'organization=new', actorUserId, insertError);
  const { id: organizationId, slug } = organization as { id: string; slug: string };

  const person = await resolveOrInviteUser(
    db,
    { email: adminEmail, firstName: adminFirstName, lastName: adminLastName },
    { action: 'createOrganization', organizationId, actorUserId },
  );
  if (!person.ok) {
    await deleteOrganization(db, organizationId);
    return person;
  }

  const { error: staffError } = await db
    .from('organization_staff')
    .insert({ organization_id: organizationId, user_id: person.data.userId, is_active: true });
  if (staffError) {
    await deleteOrganization(db, organizationId);
    return failed('createOrganization', `organization=${organizationId}`, actorUserId, staffError);
  }
  return serviceOk({ organizationId, slug });
}

/** Moves a league to another organization, or into a new one of its own when `organizationId` is null. */
export async function moveLeague(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<{ leagueId: string; organizationId: string }>> {
  const parsed = moveLeagueInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { leagueId, organizationId } = parsed.data;

  const access = await authorizePlatformAdmin(db, actorUserId);
  if (!access.ok) return access;

  const { data, error } = await db.rpc('move_league_to_organization', {
    p_league_id: leagueId,
    p_organization_id: organizationId,
  });
  if (error) {
    const hint = hintOf(error);
    if (hint === GAMES_ON_ORGANIZATION_FIELDS_HINT) {
      return serviceError('conflict', "This league has scheduled games on the organization's fields. Move or cancel them first.");
    }
    if (hint === LAST_LEAGUE_ADMIN_HINT) {
      return serviceError('conflict', 'Give the league its own league admin before moving it.');
    }
    if (hint === LEAGUE_NOT_FOUND_HINT) return serviceError('not_found', 'League not found.');
    if (hint === ORGANIZATION_NOT_FOUND_HINT) return serviceError('not_found', 'Organization not found.');
    const concurrent = concurrentWriteRefusal<{ leagueId: string; organizationId: string }>(error);
    if (concurrent) return concurrent;
    return failed('moveLeague', `league=${leagueId} organization=${organizationId ?? 'new'}`, actorUserId, error);
  }
  return serviceOk({ leagueId, organizationId: data as string });
}
