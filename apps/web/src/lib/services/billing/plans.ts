import type { SupabaseClient } from '@supabase/supabase-js';
import { setPlanInputSchema, type SetPlanInput } from '@baseball/shared';
import { authorizePlatformAdmin } from '@/lib/services/organizations/authorize';
import { invalidInput, serviceError, serviceOk, type ServiceResult } from '@/lib/services/result';
import { concurrentWriteRefusal } from '@/lib/services/write-conflict';

/** The `p_details` keys of set_subscription_plan, by input field. */
const DETAIL_COLUMNS: Record<keyof NonNullable<SetPlanInput['details']>, string> = {
  billingContactName: 'billing_contact_name',
  billingContactEmail: 'billing_contact_email',
  trialStartsAt: 'trial_starts_at',
  trialEndsAt: 'trial_ends_at',
  startsAt: 'starts_at',
  endsAt: 'ends_at',
  monthlyPriceCents: 'monthly_price_cents',
  notes: 'notes',
  includesPlayerPro: 'includes_player_pro',
  playerProGraceDays: 'player_pro_grace_days',
};

/** Only the fields given, so the function leaves the rest of the record alone. */
function detailsPayload(details: SetPlanInput['details']): Record<string, unknown> {
  const payload: Record<string, unknown> = {};
  if (!details) return payload;
  for (const [field, column] of Object.entries(DETAIL_COLUMNS)) {
    if (field in details) payload[column] = details[field as keyof typeof details] ?? null;
  }
  return payload;
}

function refusal(error: unknown): ServiceResult<never> | null {
  const { hint, details, code } = (error ?? {}) as { hint?: string; details?: string; code?: string };
  if (hint === 'organization_plan_required') {
    return serviceError('conflict', 'Put the organization on a paid plan before giving this league a higher plan.');
  }
  if (hint === 'leagues_have_paid_plans') {
    return serviceError('conflict', `Drop these leagues to Free first: ${details ?? 'its paid leagues'}.`);
  }
  if (hint === 'stripe_billing_open') return serviceError('conflict', 'This team is billed through Stripe. Manage its subscription in Stripe.');
  if (hint === 'plan_entity_not_found') return serviceError('not_found', 'Not found.');
  if (hint === 'plan_subscription_mismatch') return serviceError('invalid', 'That subscription belongs to something else.');
  if (hint === 'plan_already_open' || code === '23505') return serviceError('conflict', 'This already has an open plan. Edit that one instead.');
  return concurrentWriteRefusal<never>(error);
}

/**
 * A platform admin sets a team's, league's or organization's plan. Every rule
 * (a single-league organization's plan is its league's, a league is made paid
 * only in a paid organization, an organization stays paid under paid leagues)
 * lives in `set_subscription_plan`.
 */
export async function setPlan(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<{ subscriptionId: string }>> {
  const access = await authorizePlatformAdmin(db, actorUserId);
  if (!access.ok) return access;

  const parsed = setPlanInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const input = parsed.data;

  const { data, error } = await db.rpc('set_manual_subscription_plan', {
    p_entity_type: input.entityType,
    p_entity_id: input.entityId,
    p_tier: input.tier,
    p_status: input.status,
    p_details: detailsPayload(input.details),
    p_subscription_id: input.subscriptionId ?? null,
    p_create_only: input.createOnly ?? false,
  });
  if (error) {
    const refused = refusal(error);
    if (refused) return refused;
    console.error(
      `[billing] setPlan failed ${input.entityType}=${input.entityId} actor=${actorUserId}:`,
      error,
    );
    return serviceError('failed', 'Something went wrong. Please try again.');
  }
  return serviceOk({ subscriptionId: data as string });
}
