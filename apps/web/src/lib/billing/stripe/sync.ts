import 'server-only';

import type Stripe from 'stripe';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { tierForPrice, type StripeBillingConfig } from './config';
import { expireStripeCheckout, readStripeTeamBilling } from './store';

const metadataSchema = z.object({
  inninglink_team_id: z.string().uuid(),
  inninglink_checkout_attempt_id: z.string().uuid(),
});

function objectId(value: string | { id: string } | null | undefined): string | null {
  return typeof value === 'string' ? value : value?.id ?? null;
}

function subscriptionIdFromInvoice(invoice: Stripe.Invoice): string | null {
  const current = invoice.parent?.subscription_details?.subscription;
  // Snapshot events may use an older Stripe API version.
  const legacy = (invoice as Stripe.Invoice & { subscription?: string | { id: string } | null }).subscription;
  return objectId(current ?? legacy);
}

function periodEnd(subscription: Stripe.Subscription, item: Stripe.SubscriptionItem): string {
  const seconds = item.current_period_end ??
    (subscription as Stripe.Subscription & { current_period_end?: number }).current_period_end;
  if (typeof seconds !== 'number' || !Number.isFinite(seconds)) throw new Error('Stripe subscription has no billing period');
  return new Date(seconds * 1000).toISOString();
}

/**
 * Reconcile the canonical Stripe state, not the possibly stale event. The
 * version is read before retrieving the subscription so racing writes retry.
 * Never accept an unrelated payment-link subscription or an unapproved price.
 */
export async function syncStripeSubscription(
  db: SupabaseClient,
  stripe: Stripe,
  config: StripeBillingConfig,
  subscriptionId: string,
): Promise<void> {
  const first = await stripe.subscriptions.retrieve(subscriptionId, { expand: ['latest_invoice'] });
  const metadata = metadataSchema.safeParse(first.metadata);
  if (!metadata.success) return;
  const { inninglink_team_id: teamId, inninglink_checkout_attempt_id: attemptId } = metadata.data;

  for (let attempt = 0; attempt < 4; attempt += 1) {
    const row = await readStripeTeamBilling(db, teamId);
    if (!row || row.checkout_attempt_id !== attemptId ||
        (row.stripe_subscription_id && row.stripe_subscription_id !== subscriptionId)) return;

    const current = await stripe.subscriptions.retrieve(subscriptionId, { expand: ['latest_invoice'] });
    if (current.metadata.inninglink_team_id !== teamId ||
        current.metadata.inninglink_checkout_attempt_id !== attemptId ||
        current.livemode !== config.live) throw new Error('Stripe subscription ownership or mode mismatch');

    const item = current.items.data[0];
    if (!item || current.items.has_more || current.items.data.length !== 1 || item.quantity !== 1) {
      throw new Error('Stripe team subscription must contain one team');
    }
    const tier = tierForPrice(config, item.price);
    // The first subscription must match the reserved price. A subsequent
    // customer-portal plan change is allowed to use the other catalog prices.
    if (!row.stripe_subscription_id && item.price.id !== row.checkout_price_id) {
      throw new Error('Stripe checkout price differs from the reservation');
    }
    const invoice = current.latest_invoice;
    const paid = typeof invoice === 'object' && invoice !== null && invoice.status === 'paid' && !current.pending_update;
    const customerId = objectId(current.customer);
    if (!customerId) throw new Error('Stripe subscription has no customer');
    const { data, error } = await db.rpc('apply_stripe_team_subscription', {
      p_team_id: teamId,
      p_attempt_id: attemptId,
      p_expected_version: row.sync_version,
      p_stripe_subscription_id: subscriptionId,
      p_customer_id: customerId,
      p_stripe_status: current.status,
      p_tier: tier,
      p_monthly_price_cents: item.price.unit_amount,
      p_period_end: periodEnd(current, item),
      p_cancel_at_period_end: current.cancel_at_period_end || current.cancel_at != null,
      p_paid: paid,
    });
    if (error) throw error;
    if (data === 'applied' || data === 'ignored') return;
    if (data !== 'retry') throw new Error('Unexpected Stripe subscription sync result');
  }
  throw new Error('Concurrent Stripe subscription reconciliation needs retry');
}

export async function handleStripeEvent(
  db: SupabaseClient,
  stripe: Stripe,
  config: StripeBillingConfig,
  event: Stripe.Event,
): Promise<void> {
  if (event.livemode !== config.live) throw new Error('Stripe event mode mismatch');
  switch (event.type) {
    case 'customer.subscription.created':
    case 'customer.subscription.updated':
    case 'customer.subscription.deleted':
    case 'customer.subscription.paused':
    case 'customer.subscription.resumed':
      await syncStripeSubscription(db, stripe, config, event.data.object.id);
      return;
    case 'invoice.paid':
    case 'invoice.payment_failed': {
      const id = subscriptionIdFromInvoice(event.data.object);
      if (id) await syncStripeSubscription(db, stripe, config, id);
      return;
    }
    case 'checkout.session.completed':
    case 'checkout.session.async_payment_succeeded':
    case 'checkout.session.async_payment_failed': {
      const metadata = metadataSchema.safeParse(event.data.object.metadata);
      const id = objectId(event.data.object.subscription);
      if (metadata.success && id) await syncStripeSubscription(db, stripe, config, id);
      return;
    }
    case 'checkout.session.expired': {
      const metadata = metadataSchema.safeParse(event.data.object.metadata);
      if (metadata.success) {
        await expireStripeCheckout(db, {
          team_id: metadata.data.inninglink_team_id,
          checkout_attempt_id: metadata.data.inninglink_checkout_attempt_id,
        });
      }
      return;
    }
    default:
      return;
  }
}
