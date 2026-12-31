'use server';

import { revalidatePath } from 'next/cache';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/stateless-client';
import type { LeagueRegistrationSettingsInput } from '@baseball/shared';
import { createServerClient } from '@/lib/supabase/server';
import { saveLeagueRegistrationSettings } from '@/lib/services/registration/league-registration-settings';
import {
  acceptRegistration,
  deleteRegistration,
  rejectRegistration,
  setRegistrationPaid,
  withdrawRegistration,
} from '@/lib/services/registration/registration-review';
import type { ServiceResult } from '@/lib/services/result';

// Thin wrappers over lib/services/registration/league-registration-settings
// and registration-review, for League Admin → Registration; each returns an
// error message or null.

async function run<T>(action: (db: SupabaseClient, userId: string) => Promise<ServiceResult<T>>): Promise<string | null> {
  const auth = createServerClient();
  const {
    data: { user },
  } = await auth.auth.getUser();
  if (!user) return 'Not authenticated — please log in again.';

  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const result = await action(db, user.id);
  if (!result.ok) return result.error;

  revalidatePath('/league/admin/registration');
  // Accepting puts a player in League Players and may end a team spot.
  revalidatePath('/league/admin/players', 'layout');
  return null;
}

interface DecisionInput {
  registrationId: string;
  expectedUpdatedAt: string;
  note?: string;
}

export async function saveLeagueRegistrationSettingsAction(input: LeagueRegistrationSettingsInput): Promise<string | null> {
  const result = await run((db, userId) => saveLeagueRegistrationSettings(db, userId, input));
  if (result === null) {
    // The ages and fee show on the public form.
    revalidatePath('/o', 'layout');
    revalidatePath('/l', 'layout');
  }
  return result;
}

export async function acceptRegistrationAction(input: {
  registrationId: string;
  expectedUpdatedAt: string;
  playerId: string | null;
}): Promise<string | null> {
  return run((db, userId) => acceptRegistration(db, userId, input));
}

export async function rejectRegistrationAction(input: DecisionInput): Promise<string | null> {
  return run((db, userId) => rejectRegistration(db, userId, input));
}

export async function withdrawRegistrationAction(input: DecisionInput): Promise<string | null> {
  return run((db, userId) => withdrawRegistration(db, userId, input));
}

export async function setRegistrationPaidAction(input: {
  registrationId: string;
  paid: boolean;
  expectedUpdatedAt: string;
}): Promise<string | null> {
  return run((db, userId) => setRegistrationPaid(db, userId, input));
}

export async function deleteRegistrationAction(registrationId: string): Promise<string | null> {
  return run((db, userId) => deleteRegistration(db, userId, { registrationId }));
}
