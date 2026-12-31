import 'server-only';

import type Stripe from 'stripe';
import type { SupabaseClient } from '@supabase/supabase-js';
import { SubscriptionTier } from '@baseball/shared';
import { resolveAppOrigin } from '@/lib/auth/app-url';
import { tierForPrice, type StripeBillingConfig, type StripeTeamTier } from './config';
import { expireStripeCheckout, hasOpenStripeSubscription, readStripeTeamBilling, reserveStripeCheckout, storeCheckoutSession, type StripeTeamBilling } from './store';
import { syncStripeSubscription } from './sync';

export function teamBillingUrl(teamId: string): string {
  const origin = resolveAppOrigin();
  if (!origin) throw new Error('Missing app origin for Stripe billing');
  return new URL(`/teams/${teamId}/admin/billing`, origin).href;
}

const HOUR_MS = 60 * 60 * 1000;
const CHECKOUT_EXPIRY_HOURS = 23;
const IDEMPOTENCY_WINDOW_HOURS = 24;

/** Recover an unknown session by its unique metadata before releasing an old attempt. */
async function findReservedSession(stripe: Stripe, row: StripeTeamBilling): Promise<Stripe.Checkout.Session | null> {
  if (row.checkout_session_id) return stripe.checkout.sessions.retrieve(row.checkout_session_id);
  const start = Math.floor(Date.parse(row.checkout_started_at) / 1000);
  for await (const session of stripe.checkout.sessions.list({
    created: { gte: start - 60, lte: start + IDEMPOTENCY_WINDOW_HOURS * 3600 },
    customer: row.stripe_customer_id ?? undefined,
    limit: 100,
  })) {
    if (session.client_reference_id === row.checkout_attempt_id &&
        session.metadata?.inninglink_team_id === row.team_id &&
        session.metadata.inninglink_checkout_attempt_id === row.checkout_attempt_id) return session;
  }
  return null;
}

async function reconcileCompletedCheckout(
  db: SupabaseClient, stripe: Stripe, config: StripeBillingConfig, session: Stripe.Checkout.Session,
): Promise<void> {
  const subscriptionId = typeof session.subscription === 'string' ? session.subscription : session.subscription?.id;
  if (subscriptionId) await syncStripeSubscription(db, stripe, config, subscriptionId);
}

function reservationAge(row: StripeTeamBilling): number {
  return Date.now() - Date.parse(row.checkout_started_at);
}

export async function startTeamCheckout(
  db: SupabaseClient, stripe: Stripe, config: StripeBillingConfig,
  teamId: string, actorId: string, tier: StripeTeamTier,
): Promise<string> {
  const priceId = config.prices[tier];
  if (tierForPrice(config, await stripe.prices.retrieve(priceId)) !== tier) throw new Error('Stripe price mismatch');
  const billingUrl = teamBillingUrl(teamId);
  let reservation = await reserveStripeCheckout(db, teamId, actorId, priceId);
  const age = reservationAge(reservation);
  if (reservation.checkout_session_id || age >= (CHECKOUT_EXPIRY_HOURS - 0.5) * HOUR_MS) {
    const existing = await findReservedSession(stripe, reservation);
    if (existing?.status === 'open' && existing.url) return existing.url;
    if (existing?.status === 'complete') {
      await reconcileCompletedCheckout(db, stripe, config, existing);
      return `${billingUrl}?checkout=success`;
    }
    if (existing?.status === 'expired' || (!existing && age >= IDEMPOTENCY_WINDOW_HOURS * HOUR_MS)) {
      await expireStripeCheckout(db, reservation);
      reservation = await reserveStripeCheckout(db, teamId, actorId, priceId);
    } else {
      throw new Error('A previous checkout is still being reconciled');
    }
  }
  const metadata = {
    inninglink_team_id: teamId,
    inninglink_checkout_attempt_id: reservation.checkout_attempt_id,
  };
  // The fixed session expiry is part of the idempotent request. By the time
  // Stripe may prune this key, every session created with it has expired or
  // completed. A completed session is reconciled instead of opening another.
  const expiresAt = Math.floor(Date.parse(reservation.checkout_started_at) / 1000) + CHECKOUT_EXPIRY_HOURS * 3600;
  const session = await stripe.checkout.sessions.create({
    mode: 'subscription',
    customer: reservation.stripe_customer_id ?? undefined,
    client_reference_id: reservation.checkout_attempt_id,
    allowed_payment_method_types: ['card'],
    line_items: [{ price: priceId, quantity: 1 }],
    metadata,
    subscription_data: { metadata },
    expires_at: expiresAt,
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
  const session = await findReservedSession(stripe, row);
  if (!session) {
    if (reservationAge(row) >= IDEMPOTENCY_WINDOW_HOURS * HOUR_MS) {
      await expireStripeCheckout(db, row);
      return;
    }
    throw new Error('Resume the pending checkout before canceling it');
  }
  if (session.status === 'open') await stripe.checkout.sessions.expire(session.id);
  if (session.status === 'complete') {
    await reconcileCompletedCheckout(db, stripe, config, session);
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
