'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/stateless-client';
import { createServerClient } from '@/lib/supabase/server';
import { setLeagueSchedulesGames } from '@/lib/services/league-admin/league-managed-teams';
import { setActiveLeagueAction } from '@/lib/league-admin/active-league-actions';
import {
  createOrganizationLeague,
  updateOrganization,
} from '@/lib/services/organizations/organizations';
import {
  addOrganizationAdmin,
  removeOrganizationAdmin,
} from '@/lib/services/organizations/organization-staff';
import {
  createPlayingField,
  deactivatePlayingField,
  updatePlayingField,
} from '@/lib/services/playing-fields/playing-fields';
import type { ServiceResult } from '@/lib/services/result';

// Thin wrappers over lib/services/organizations; each returns { error? }.

export type OrganizationActionResult = { error?: string };

type Outcome<T> = { result: ServiceResult<T> } | { error: string };

async function call<T>(
  action: (db: SupabaseClient, userId: string) => Promise<ServiceResult<T>>,
): Promise<Outcome<T>> {
  const auth = createServerClient();
  const { data: { user } } = await auth.auth.getUser();
  if (!user) return { error: 'Not authenticated — please log in again.' };

  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  return { result: await action(db, user.id) };
}

function pagePath(orgSlug: string): string {
  return `/organization/${orgSlug}`;
}

export async function updateOrganizationAction(
  orgSlug: string,
  input: { organizationId: string; name: string; stateCode: string | null; logoUrl: string | null },
): Promise<OrganizationActionResult> {
  const outcome = await call((db, userId) => updateOrganization(db, userId, input));
  if ('error' in outcome) return outcome;
  if (!outcome.result.ok) return { error: outcome.result.error };
  revalidatePath(pagePath(orgSlug));
  return {};
}

export async function addOrganizationAdminAction(
  orgSlug: string,
  input: { organizationId: string; email: string; firstName: string; lastName: string },
): Promise<OrganizationActionResult & { invited?: boolean }> {
  const outcome = await call((db, userId) => addOrganizationAdmin(db, userId, input));
  if ('error' in outcome) return outcome;
  if (!outcome.result.ok) return { error: outcome.result.error };
  revalidatePath(pagePath(orgSlug));
  return { invited: outcome.result.data.invited };
}

export async function removeOrganizationAdminAction(
  orgSlug: string,
  input: { organizationId: string; staffId: string },
): Promise<OrganizationActionResult> {
  const outcome = await call((db, userId) => removeOrganizationAdmin(db, userId, input));
  if ('error' in outcome) return outcome;
  if (!outcome.result.ok) return { error: outcome.result.error };
  revalidatePath(pagePath(orgSlug));
  return {};
}

export async function createOrganizationLeagueAction(
  orgSlug: string,
  input: { organizationId: string; name: string; schedulesGames?: boolean },
): Promise<OrganizationActionResult> {
  const outcome = await call((db, userId) => createOrganizationLeague(db, userId, input));
  if ('error' in outcome) return outcome;
  if (!outcome.result.ok) return { error: outcome.result.error };

  const { leagueId } = outcome.result.data;
  revalidatePath(pagePath(orgSlug));
  // The wizard URL carries the league id, so the cookie only remembers it: a
  // refusal or failure is logged and the redirect still goes ahead.
  try {
    const remembered = await setActiveLeagueAction(leagueId);
    if (!remembered.ok) {
      console.error(
        `[organizations] remember new league refused organization=${input.organizationId} league=${leagueId}`,
      );
    }
  } catch (err) {
    console.error(
      `[organizations] remember new league failed organization=${input.organizationId} league=${leagueId}:`,
      err,
    );
  }
  redirect(`/league/setup?leagueId=${encodeURIComponent(leagueId)}`);
}

export async function setOrganizationLeagueSchedulesGamesAction(
  orgSlug: string,
  input: { leagueId: string; schedulesGames: boolean },
): Promise<OrganizationActionResult> {
  const outcome = await call((db, userId) => setLeagueSchedulesGames(db, userId, input));
  if ('error' in outcome) return outcome;
  if (!outcome.result.ok) return { error: outcome.result.error };
  revalidatePath(pagePath(orgSlug));
  revalidatePath('/league/admin');
  return {};
}

// The Fields card acts through a league of the organization (an organization
// admin holds a league-admin seat in each); the field services authorize that seat.

async function runFieldService<T>(
  orgSlug: string,
  action: (db: SupabaseClient, userId: string) => Promise<ServiceResult<T>>,
): Promise<string | null> {
  const outcome = await call(action);
  if ('error' in outcome) return outcome.error;
  if (!outcome.result.ok) return outcome.result.error;
  revalidatePath(pagePath(orgSlug));
  revalidatePath('/league/admin/fields');
  return null;
}

export async function createOrganizationFieldAction(orgSlug: string, input: unknown): Promise<string | null> {
  return runFieldService(orgSlug, (db, userId) => createPlayingField(db, userId, input));
}

export async function updateOrganizationFieldAction(orgSlug: string, input: unknown): Promise<string | null> {
  return runFieldService(orgSlug, (db, userId) => updatePlayingField(db, userId, input));
}

export async function deactivateOrganizationFieldAction(orgSlug: string, input: unknown): Promise<string | null> {
  return runFieldService(orgSlug, (db, userId) => deactivatePlayingField(db, userId, input));
}
