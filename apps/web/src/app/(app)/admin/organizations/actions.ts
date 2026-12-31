'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { createClient } from '@/lib/supabase/stateless-client';
import { createServerClient } from '@/lib/supabase/server';
import {
  createOrganization,
  moveLeague,
} from '@/lib/services/organizations/platform-organizations';
import { setPlan } from '@/lib/services/billing/plans';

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

/** `organizationId` may be empty (move the league into an organization of its own). */
export async function moveLeagueAction(
  _prevState: { error?: string } | null | undefined,
  formData: FormData,
): Promise<{ error?: string }> {
  const actor = await currentUserId();
  if ('error' in actor) return { error: actor.error };

  const result = await moveLeague(serviceDb(), actor.userId, {
    leagueId: text(formData, 'leagueId') ?? '',
    organizationId: text(formData, 'organizationId') ?? null,
  });
  if (!result.ok) return { error: result.error };

  const fromOrganizationId = text(formData, 'currentOrganizationId');
  if (fromOrganizationId) revalidatePath(`/admin/organizations/${fromOrganizationId}`);
  revalidatePath(`/admin/organizations/${result.data.organizationId}`);
  revalidatePath('/admin/organizations');
  return {};
}

/** A league's or organization's plan from the Plan control. Null when saved, else the error. */
export async function setPlanAction(input: {
  entityType: 'league' | 'organization';
  entityId: string;
  tier: string;
  status: string;
  includesPlayerPro: boolean;
  /** Left out keeps the stored grace days. */
  playerProGraceDays?: number;
}): Promise<string | null> {
  const actor = await currentUserId();
  if ('error' in actor) return actor.error;

  const { includesPlayerPro, playerProGraceDays, ...plan } = input;
  const result = await setPlan(serviceDb(), actor.userId, {
    ...plan,
    details: {
      includesPlayerPro,
      ...(playerProGraceDays === undefined ? {} : { playerProGraceDays }),
    },
  });
  if (!result.ok) return result.error;

  revalidatePath('/admin/organizations', 'layout');
  revalidatePath('/admin/billing');
  return null;
}
