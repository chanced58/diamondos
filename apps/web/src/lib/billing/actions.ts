'use server';

import { createClient } from '@/lib/supabase/stateless-client';
import { createServerClient } from '@/lib/supabase/server';
import { applyLeaguePlan } from '@/lib/services/billing/use-league-plan';

/**
 * Moves a team held back by its own Free record to its league's plan; an error
 * message, or null. `confirmation` is the review's, for what the coach was shown.
 */
export async function applyLeaguePlanAction(teamId: string, confirmation: string): Promise<string | null> {
  const auth = createServerClient();
  const {
    data: { user },
  } = await auth.auth.getUser();
  if (!user) return 'Not authenticated — please log in again.';

  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const result = await applyLeaguePlan(db, user.id, { teamId, confirmation });
  return result.ok ? null : result.error;
}

/** Opens the hosted Stripe flow only after re-authorizing and re-evaluating the review. */
export async function startStripePlanChangeAction(input: unknown) {
  const auth = createServerClient();
  const { data: { user } } = await auth.auth.getUser();
  if (!user) return { ok: false as const, error: 'Not authenticated — please log in again.' };
  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const { startStripePlanChange } = await import('@/lib/services/billing/stripe-actions');
  return startStripePlanChange(db, user.id, input);
}

export async function manageStripeBillingAction(input: unknown) {
  const auth = createServerClient();
  const { data: { user } } = await auth.auth.getUser();
  if (!user) return { ok: false as const, error: 'Not authenticated — please log in again.' };
  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const { stripeBillingAccountAction } = await import('@/lib/services/billing/stripe-actions');
  return stripeBillingAccountAction(db, user.id, input);
}
