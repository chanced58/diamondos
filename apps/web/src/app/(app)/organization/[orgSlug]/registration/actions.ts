'use server';

import { revalidatePath } from 'next/cache';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/stateless-client';
import type { RegistrationPeriodInput, RegistrationQuestionInput } from '@baseball/shared';
import { createServerClient } from '@/lib/supabase/server';
import {
  saveRegistrationPeriod,
  saveRegistrationQuestions,
  setRegistrationPeriodStatus,
} from '@/lib/services/registration/registration-periods';
import type { ServiceResult } from '@/lib/services/result';
import type { RegistrationPeriodStatus, SavePeriodResult } from '@/components/registration/RegistrationPeriodEditor';

// Thin wrappers over lib/services/registration/registration-periods, for the
// organization Registration page and, for a one-league organization, League
// Admin → Registration. Each answers an error message or null.

async function run<T>(
  action: (db: SupabaseClient, userId: string) => Promise<ServiceResult<T>>,
): Promise<{ error: string } | { error: null; data: T }> {
  const auth = createServerClient();
  const {
    data: { user },
  } = await auth.auth.getUser();
  if (!user) return { error: 'Not authenticated — please log in again.' };

  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const result = await action(db, user.id);
  if (!result.ok) return { error: result.error };

  revalidatePath('/organization', 'layout');
  revalidatePath('/league/admin/registration');
  // The public form and the "Register for" buttons follow the period.
  revalidatePath('/o', 'layout');
  revalidatePath('/l', 'layout');
  return { error: null, data: result.data };
}

export async function saveRegistrationPeriodAction(input: RegistrationPeriodInput): Promise<SavePeriodResult> {
  const result = await run((db, userId) => saveRegistrationPeriod(db, userId, input));
  return result.error === null ? { error: null, periodId: result.data.periodId } : result;
}

export async function setRegistrationPeriodStatusAction(input: {
  periodId: string;
  status: RegistrationPeriodStatus;
  expectedUpdatedAt: string;
}): Promise<string | null> {
  return (await run((db, userId) => setRegistrationPeriodStatus(db, userId, input))).error;
}

export async function saveRegistrationQuestionsAction(input: {
  periodId: string;
  questions: RegistrationQuestionInput[];
}): Promise<string | null> {
  return (await run((db, userId) => saveRegistrationQuestions(db, userId, input))).error;
}
