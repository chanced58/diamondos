'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { createClient } from '@supabase/supabase-js';
import { createServerClient } from '@/lib/supabase/server';
import {
  attachLeague,
  createOrganization,
  detachLeague,
} from '@/lib/services/organizations/platform-organizations';

function serviceDb() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
}

async function currentUserId(): Promise<{ userId: string } | { error: string }> {
  const { data: { user }, error } = await createServerClient().auth.getUser();
  if (error) {
    console.error('[admin-organizations] auth lookup failed:', error);
    return { error: 'Could not verify your session. Please log in again.' };
  }
  if (!user) return { error: 'Not authenticated — please log in again.' };
  return { userId: user.id };
}

function text(formData: FormData, key: string): string | undefined {
  const value = ((formData.get(key) as string | null) ?? '').trim();
  return value.length > 0 ? value : undefined;
}

export async function createOrganizationAction(
  _prevState: string | null | undefined,
  formData: FormData,
): Promise<string | null> {
  const actor = await currentUserId();
  if ('error' in actor) return actor.error;

  const result = await createOrganization(serviceDb(), actor.userId, {
    name: text(formData, 'name') ?? '',
    stateCode: text(formData, 'stateCode'),
    adminEmail: (text(formData, 'adminEmail') ?? '').toLowerCase(),
    adminFirstName: text(formData, 'adminFirstName'),
    adminLastName: text(formData, 'adminLastName'),
  });
  if (!result.ok) return result.error;

  revalidatePath('/admin/organizations');
  redirect(`/admin/organizations/${result.data.organizationId}`);
}

export async function attachLeagueAction(
  _prevState: { error?: string } | null | undefined,
  formData: FormData,
): Promise<{ error?: string }> {
  const actor = await currentUserId();
  if ('error' in actor) return { error: actor.error };

  const organizationId = text(formData, 'organizationId') ?? '';
  const result = await attachLeague(serviceDb(), actor.userId, {
    organizationId,
    leagueId: text(formData, 'leagueId') ?? '',
  });
  if (!result.ok) return { error: result.error };

  revalidatePath(`/admin/organizations/${organizationId}`);
  revalidatePath('/admin/organizations');
  return {};
}

export async function detachLeagueAction(
  _prevState: { error?: string } | null | undefined,
  formData: FormData,
): Promise<{ error?: string }> {
  const actor = await currentUserId();
  if ('error' in actor) return { error: actor.error };

  const organizationId = text(formData, 'organizationId') ?? '';
  const result = await detachLeague(serviceDb(), actor.userId, { leagueId: text(formData, 'leagueId') ?? '' });
  if (!result.ok) return { error: result.error };

  revalidatePath(`/admin/organizations/${organizationId}`);
  revalidatePath('/admin/organizations');
  return {};
}
