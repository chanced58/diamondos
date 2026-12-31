import 'server-only';

import type Stripe from 'stripe';
import type { SupabaseClient } from '@supabase/supabase-js';
import { SubscriptionTier } from '@baseball/shared';
import { resolveAppOrigin } from '@/lib/auth/app-url';
import { tierForPrice, type StripeBillingConfig, type StripeTeamTier } from './config';
import { expireStripeCheckout, hasOpenStripeSubscription, readStripeTeamBilling, reserveStripeCheckout, storeCheckoutSession } from './store';
import { syncStripeSubscription } from './sync';

export function teamBillingUrl(teamId: string): string {
  const origin = resolveAppOrigin();
  if (!origin) throw new Error('Missing app origin for Stripe billing');
  return new URL(`/teams/${teamId}/admin/billing`, origin).href;
}

export async function startTeamCheckout(
  db: SupabaseClient, stripe: Stripe, config: StripeBillingConfig,
  teamId: string, actorId: string, tier: StripeTeamTier,
): Promise<string> {
  const priceId = config.prices[tier];
  if (tierForPrice(config, await stripe.prices.retrieve(priceId)) !== tier) throw new Error('Stripe price mismatch');
  const billingUrl = teamBillingUrl(teamId);
  let reservation = await reserveStripeCheckout(db, teamId, actorId, priceId);
  if (reservation.checkout_session_id) {
    const existing = await stripe.checkout.sessions.retrieve(reservation.checkout_session_id);
    if (existing.status === 'open' && existing.url) return existing.url;
    if (existing.status === 'complete') {
      const subscriptionId = typeof existing.subscription === 'string' ? existing.subscription : existing.subscription?.id;
      if (subscriptionId) await syncStripeSubscription(db, stripe, config, subscriptionId);
      return `${billingUrl}?checkout=success`;
    }
    if (existing.status !== 'expired') throw new Error('Stripe checkout is not available');
    await expireStripeCheckout(db, reservation);
    reservation = await reserveStripeCheckout(db, teamId, actorId, priceId);
  }
  const metadata = {
    inninglink_team_id: teamId,
    inninglink_checkout_attempt_id: reservation.checkout_attempt_id,
  };
  // Stripe retains idempotency keys for at least 24 hours. Never create a
  // second session with a key that may already have been pruned.
  if (Date.now() - Date.parse(reservation.checkout_started_at) >= 23 * 60 * 60 * 1000) {
    throw new Error('A prior checkout needs reconciliation before another can be created');
  }
  const session = await stripe.checkout.sessions.create({
    mode: 'subscription',
    customer: reservation.stripe_customer_id ?? undefined,
    client_reference_id: reservation.checkout_attempt_id,
    allowed_payment_method_types: ['card'],
    line_items: [{ price: priceId, quantity: 1 }],
    metadata,
    subscription_data: { metadata },
    success_url: `${billingUrl}?checkout=success`,
    cancel_url: `${billingUrl}?checkout=cancelled`,
  }, { idempotencyKey: `inninglink-team-checkout-${reservation.checkout_attempt_id}` });
  await storeCheckoutSession(db, reservation, session.id);
  if (!session.url) throw new Error('Stripe checkout did not return a URL');
  return session.url;
}

export async function cancelPendingCheckout(db: SupabaseClient, stripe: Stripe, config: StripeBillingConfig, teamId: string): Promise<void> {
  const row = await readStripeTeamBilling(db, teamId);
  if (!row || row.stripe_status !== 'checkout_pending') return;
  if (!row.checkout_session_id) throw new Error('Resume the pending checkout before canceling it');
  const session = await stripe.checkout.sessions.retrieve(row.checkout_session_id);
  if (session.status === 'open') await stripe.checkout.sessions.expire(session.id);
  if (session.status === 'complete') {
    const subscriptionId = typeof session.subscription === 'string' ? session.subscription : session.subscription?.id;
    if (subscriptionId) await syncStripeSubscription(db, stripe, config, subscriptionId);
    return;
  }
  await expireStripeCheckout(db, row);
}

/** A scoped portal flow follows the app's review and returns to that team's page. */
export async function teamPortalSession(
  db: SupabaseClient, stripe: Stripe, config: StripeBillingConfig, teamId: string,
  action: StripeTeamTier | SubscriptionTier.FREE | 'manage',
): Promise<string> {
  const row = await readStripeTeamBilling(db, teamId);
  if (!row || !hasOpenStripeSubscription(row) || !row.stripe_customer_id || !row.stripe_subscription_id) {
    throw new Error('No Stripe subscription is associated with this team');
  }
  const current = await stripe.subscriptions.retrieve(row.stripe_subscription_id);
  const customerId = typeof current.customer === 'string' ? current.customer : current.customer.id;
  if (customerId !== row.stripe_customer_id || current.metadata.inninglink_team_id !== teamId || current.livemode !== config.live) {
    throw new Error('Stripe subscription ownership mismatch');
  }
  const returnUrl = teamBillingUrl(teamId);
  const after_completion = { type: 'redirect' as const, redirect: { return_url: returnUrl } };
  let flow: Stripe.BillingPortal.SessionCreateParams.FlowData;
  if (action === 'manage') {
    flow = { type: 'payment_method_update', after_completion };
  } else {
    if (action === SubscriptionTier.FREE) {
      flow = { type: 'subscription_cancel', subscription_cancel: { subscription: current.id }, after_completion };
    } else {
      const item = current.items.data[0];
      if (!item || current.items.data.length !== 1 || current.items.has_more || item.quantity !== 1) {
        throw new Error('Invalid Stripe subscription for plan change');
      }
      const priceId = config.prices[action];
      tierForPrice(config, await stripe.prices.retrieve(priceId));
      flow = {
        type: 'subscription_update_confirm',
        subscription_update_confirm: { subscription: current.id, items: [{ id: item.id, price: priceId, quantity: 1 }] },
        after_completion,
      };
    }
  }

  const session = await stripe.billingPortal.sessions.create({
    customer: customerId,
    configuration: config.portalConfiguration,
    return_url: returnUrl,
    flow_data: flow,
  });
  return session.url;
}
