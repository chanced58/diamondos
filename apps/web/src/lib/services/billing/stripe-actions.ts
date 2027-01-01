import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { SubscriptionTier } from '@baseball/shared';
import { keepCurrentStripePlan } from '@/lib/billing/stripe/account';
import { cancelInactiveStripeSubscription, cancelPendingCheckout, startTeamCheckout, StripeBillingConflict, teamPortalSession } from '@/lib/billing/stripe/checkout';
import { createStripeClient, isStripeTeamTier, stripeBillingConfig } from '@/lib/billing/stripe/config';
import { authorizeBilling } from './authorize';
import { loadPlanChangeReview } from './preview-change';
import { loadBilling } from './load-billing';
import { invalidInput, serviceError, serviceOk, type ServiceResult } from '../result';

const changeSchema = z.object({
  teamId: z.string().uuid(),
  plan: z.nativeEnum(SubscriptionTier),
  period: z.literal('monthly'),
  players: z.literal(false),
  confirmation: z.string().length(64),
  understood: z.boolean(),
});

function stripeFailure<T>(teamId: string, error: unknown): ServiceResult<T> {
  console.error(`[billing.stripe] Action failed team=${teamId}`, error);
  if (error instanceof StripeBillingConflict) return serviceError('conflict', error.message);
  const { hint } = (error ?? {}) as { hint?: string };
  if (hint === 'stripe_billing_open') return serviceError('conflict', 'Finish or cancel the existing checkout first.');
  if (hint === 'stripe_manual_plan') return serviceError('conflict', 'This team has a manually managed plan. Contact InningLink.');
  return serviceError('failed', 'Stripe billing is unavailable right now. Please try again.');
}

export async function startStripePlanChange(db: SupabaseClient, actorId: string, input: unknown): Promise<ServiceResult<string>> {
  const parsed = changeSchema.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  const { teamId, plan, period, players, confirmation, understood } = parsed.data;
  try {
    const config = stripeBillingConfig();
    if (!config) return serviceError('unavailable', 'Stripe billing is not available.');
    const reviewed = await loadPlanChangeReview(db, actorId, { type: 'team', id: teamId, plan, period, players });
    if (!reviewed.ok) return reviewed;
    const review = reviewed.data;
    if (review.readOnly || !review.stripeAction || review.unavailable || review.confirmation !== confirmation ||
        review.to.tier !== plan || review.to.playerProfiles) {
      return serviceError('conflict', 'The plan has changed. Reload and review your changes again.');
    }
    if ((review.losses.length > 0 || review.playerProfilesEnd || review.kind === 'downgrade' || review.kind === 'cancel') && !understood) {
      return serviceError('invalid', 'Confirm that you understand the changes first.');
    }

    const stripe = createStripeClient(config);
    if (review.kind === 'subscribe' && isStripeTeamTier(plan)) {
      return serviceOk(await startTeamCheckout(db, stripe, config, teamId, actorId, plan));
    }
    if (plan === SubscriptionTier.FREE || isStripeTeamTier(plan)) {
      return serviceOk(await teamPortalSession(db, stripe, config, teamId, plan));
    }
    return serviceError('invalid', 'This plan is not available for Stripe billing.');
  } catch (error) {
    return stripeFailure(teamId, error);
  }
}

export async function stripeBillingAccountAction(db: SupabaseClient, actorId: string, input: unknown): Promise<ServiceResult<string | null>> {
  const parsed = z.object({ teamId: z.string().uuid(), action: z.enum(['manage', 'cancel_checkout', 'keep_plan', 'cancel_subscription']), confirmed: z.literal(true).optional() }).safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  const { teamId, action } = parsed.data;
  const access = await authorizeBilling(db, actorId, { type: 'team', id: teamId });
  if (!access.ok) return access;
  if (access.data.readOnly) return serviceError('forbidden', 'Only team billing administrators can make changes.');

  try {
    const config = stripeBillingConfig();
    if (!config) return serviceError('unavailable', 'Stripe billing is not available.');
    const stripe = createStripeClient(config);
    if (action === 'cancel_checkout') {
      await cancelPendingCheckout(db, stripe, config, teamId);
      return serviceOk(null);
    }
    if (action === 'keep_plan') {
      await keepCurrentStripePlan(db, stripe, config, teamId);
      return serviceOk(null);
    }
    if (action === 'cancel_subscription') {
      if (!parsed.data.confirmed) return serviceError('invalid', 'Confirm that you want to end your Stripe subscription.');
      const billing = await loadBilling(db, actorId, { type: 'team', id: teamId });
      if (!billing.ok) return billing;
      if (!billing.data.stripe?.hasSubscription || billing.data.state.kind === 'stripe') {
        return serviceError('conflict', 'Review the cancellation from your current plan first.');
      }
      return serviceOk(await cancelInactiveStripeSubscription(db, stripe, config, teamId));
    }
    return serviceOk(await teamPortalSession(db, stripe, config, teamId, 'manage'));
  } catch (error) {
    return stripeFailure(teamId, error);
  }
}
