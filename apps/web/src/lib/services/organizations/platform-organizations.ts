import type { SupabaseClient } from '@supabase/supabase-js';
import { attachLeagueInputSchema, createOrganizationInputSchema, detachLeagueInputSchema } from '@baseball/shared';
import { authorizePlatformAdmin } from './authorize';
import { resolveOrInviteUser } from './organization-staff';
import { invalidInput, serviceError, serviceOk, type ServiceResult } from '../result';

/**
 * What DiamondOS (platform admins) does with organizations: create one with
 * its first admin, list them, and move leagues in and out. Moving a league
 * runs the organization's admin-seat sync in the database; a league that
 * doesn't schedule its own games with real teams can't join, and one whose
 * only admins came from the organization can't leave.
 */

const SCHEDULED_GAMES_HINT = 'organization_league_requires_scheduled_games';
const LAST_LEAGUE_ADMIN_HINT = 'last_league_admin';
const GAMES_ON_ORGANIZATION_FIELDS_HINT = 'league_has_games_on_organization_fields';
const ALREADY_IN_ORGANIZATION = 'This league is already in an organization.';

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

export async function listOrganizations(
  db: SupabaseClient,
  actorUserId: string,
): Promise<ServiceResult<Array<{ id: string; name: string; slug: string; leagueCount: number; adminCount: number }>>> {
  const access = await authorizePlatformAdmin(db, actorUserId);
  if (!access.ok) return access;

  const [organizationsRead, leaguesRead, staffRead] = await Promise.all([
    db.from('organizations').select('id, name, slug').order('name'),
    db.from('leagues').select('organization_id').not('organization_id', 'is', null),
    db.from('organization_staff').select('organization_id').eq('is_active', true),
  ]);
  const readError = organizationsRead.error ?? leaguesRead.error ?? staffRead.error;
  if (readError) return failed('listOrganizations', '', actorUserId, readError);

  const count = (rows: unknown) => {
    const counts = new Map<string, number>();
    for (const row of (rows ?? []) as Array<{ organization_id: string | null }>) {
      if (row.organization_id) counts.set(row.organization_id, (counts.get(row.organization_id) ?? 0) + 1);
    }
    return counts;
  };
  const leagueCounts = count(leaguesRead.data);
  const adminCounts = count(staffRead.data);

  return serviceOk(
    ((organizationsRead.data ?? []) as Array<{ id: string; name: string; slug: string }>).map((organization) => ({
      id: organization.id,
      name: organization.name,
      slug: organization.slug,
      leagueCount: leagueCounts.get(organization.id) ?? 0,
      adminCount: adminCounts.get(organization.id) ?? 0,
    })),
  );
}

async function readLeague(db: SupabaseClient, leagueId: string) {
  const { data, error } = await db.from('leagues').select('id, organization_id').eq('id', leagueId).maybeSingle();
  return { league: data as { id: string; organization_id: string | null } | null, error };
}

export async function attachLeague(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<{ leagueId: string }>> {
  const parsed = attachLeagueInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { organizationId, leagueId } = parsed.data;

  const access = await authorizePlatformAdmin(db, actorUserId);
  if (!access.ok) return access;

  const subject = `organization=${organizationId} league=${leagueId}`;
  const { data: organization, error: organizationError } = await db.from('organizations').select('id').eq('id', organizationId).maybeSingle();
  if (organizationError) return failed('attachLeague', subject, actorUserId, organizationError);
  if (!organization) return serviceError('not_found', 'Organization not found.');

  const { league, error: leagueError } = await readLeague(db, leagueId);
  if (leagueError) return failed('attachLeague', subject, actorUserId, leagueError);
  if (!league) return serviceError('not_found', 'League not found.');
  if (league.organization_id === organizationId) return serviceOk({ leagueId });
  if (league.organization_id) return serviceError('conflict', ALREADY_IN_ORGANIZATION);

  // Only while the league is still in no organization, so two attaches at once can't both win.
  const { data, error } = await db
    .from('leagues')
    .update({ organization_id: organizationId })
    .eq('id', leagueId)
    .is('organization_id', null)
    .select('id');
  if (error) {
    if (hintOf(error) === SCHEDULED_GAMES_HINT) {
      return serviceError('conflict', 'This league has to schedule its own games with real teams before it can join an organization.');
    }
    return failed('attachLeague', subject, actorUserId, error);
  }
  if (!data || (data as unknown[]).length === 0) return serviceError('conflict', ALREADY_IN_ORGANIZATION);
  return serviceOk({ leagueId });
}

export async function detachLeague(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<{ leagueId: string }>> {
  const parsed = detachLeagueInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { leagueId } = parsed.data;

  const access = await authorizePlatformAdmin(db, actorUserId);
  if (!access.ok) return access;

  const subject = `league=${leagueId}`;
  const { league, error: leagueError } = await readLeague(db, leagueId);
  if (leagueError) return failed('detachLeague', subject, actorUserId, leagueError);
  if (!league) return serviceError('not_found', 'League not found.');
  if (!league.organization_id) return serviceOk({ leagueId });

  // Clear only the attachment read above, so a concurrent move to another organization survives.
  const { data, error } = await db
    .from('leagues')
    .update({ organization_id: null })
    .eq('id', leagueId)
    .eq('organization_id', league.organization_id)
    .select('id');
  if (error) {
    // The seat sync would remove the league's last admin: its only admins came from the organization.
    if (hintOf(error) === LAST_LEAGUE_ADMIN_HINT) {
      return serviceError('conflict', 'Give the league its own league admin before removing it from the organization.');
    }
    // The league still has future scheduled games on fields the organization owns.
    if (hintOf(error) === GAMES_ON_ORGANIZATION_FIELDS_HINT) {
      return serviceError('conflict', "This league has scheduled games on the organization's fields. Move or cancel them first.");
    }
    return failed('detachLeague', subject, actorUserId, error);
  }
  if (!data || (data as unknown[]).length === 0) {
    return serviceError('conflict', 'This league changed. Refresh and try again.');
  }
  return serviceOk({ leagueId });
}
