import 'server-only';

import type Stripe from 'stripe';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createStripeClient, tierForPriceId, type StripeBillingConfig, type StripeTeamTier } from './config';
import { hasOpenStripeSubscription, readStripeTeamBilling, type StripeTeamBilling } from './store';
import { syncStripeSubscription } from './sync';

interface ScheduledPlan {
  tier: StripeTeamTier;
  effectiveAt: string;
}

export interface StripeBillingSummary {
  status: string | null;
  hasSubscription: boolean;
  pendingCheckout: boolean;
  periodEnd: string | null;
  cancelAt: string | null;
  cancelAtPeriodEnd: boolean;
  scheduledPlan: ScheduledPlan | null;
  scheduleActive: boolean;
  invoices: { date: string; totalCents: number; status: string; href: string | null }[];
  invoicesUnavailable: boolean;
}

function nextPlan(schedule: Stripe.SubscriptionSchedule | null, config: StripeBillingConfig): ScheduledPlan | null {
  if (!schedule || schedule.status !== 'active' || !schedule.current_phase) return null;
  const next = schedule.phases.find((phase) => phase.start_date >= schedule.current_phase!.end_date);
  if (!next || next.items.length !== 1 || next.items[0].quantity !== 1) return null;
  const price = next.items[0].price;
  const priceId = typeof price === 'string' ? price : price.id;
  const tier = tierForPriceId(config, priceId);
  return tier ? { tier, effectiveAt: new Date(next.start_date * 1000).toISOString() } : null;
}

async function retrieveOwnedSubscription(stripe: Stripe, config: StripeBillingConfig, row: StripeTeamBilling): Promise<Stripe.Subscription> {
  if (!row.stripe_subscription_id) throw new Error('No Stripe subscription ID');
  const subscription = await stripe.subscriptions.retrieve(row.stripe_subscription_id, { expand: ['schedule'] });
  const customerId = typeof subscription.customer === 'string' ? subscription.customer : subscription.customer.id;
  if (subscription.metadata.inninglink_team_id !== row.team_id || customerId !== row.stripe_customer_id ||
      subscription.livemode !== config.live) throw new Error('Stripe subscription ownership mismatch');
  return subscription;
}

export async function stripeBillingSummary(config: StripeBillingConfig, row: StripeTeamBilling | null): Promise<StripeBillingSummary> {
  const summary: StripeBillingSummary = {
    status: row?.stripe_status ?? null,
    hasSubscription: row !== null && hasOpenStripeSubscription(row),
    pendingCheckout: row?.stripe_status === 'checkout_pending',
    periodEnd: row?.current_period_end ?? null,
    cancelAt: row?.cancel_at_period_end ? row.current_period_end : null,
    cancelAtPeriodEnd: row?.cancel_at_period_end ?? false,
    scheduledPlan: null,
    scheduleActive: false,
    invoices: [],
    invoicesUnavailable: false,
  };
  if (!row?.stripe_customer_id) return summary;
  const stripe = createStripeClient(config);
  if (summary.hasSubscription) {
    try {
      const subscription = await retrieveOwnedSubscription(stripe, config, row);
      summary.cancelAtPeriodEnd = subscription.cancel_at_period_end || subscription.cancel_at != null;
      summary.cancelAt = subscription.cancel_at != null
        ? new Date(subscription.cancel_at * 1000).toISOString()
        : subscription.cancel_at_period_end ? summary.periodEnd : null;
      if (typeof subscription.schedule === 'object') {
        summary.scheduleActive = subscription.schedule?.status === 'active';
        summary.scheduledPlan = nextPlan(subscription.schedule, config);
      }
    } catch (error) {
      console.error(`[billing.stripe] Scheduled changes unavailable team=${row.team_id}`, error);
    }
  }
  try {
    const list = await stripe.invoices.list({ customer: row.stripe_customer_id, limit: 10 });
    summary.invoices = list.data.filter((invoice) => invoice.livemode === config.live).map((invoice) => ({
      date: new Date(invoice.created * 1000).toISOString(), totalCents: invoice.total,
      status: invoice.status ?? 'unknown', href: invoice.hosted_invoice_url ?? null,
    }));
  } catch (error) {
    console.error(`[billing.stripe] Invoice history unavailable team=${row.team_id}`, error);
    summary.invoicesUnavailable = true;
  }
  return summary;
}

/** Undo a scheduled cancellation or the portal's scheduled downgrade; no new payment is made. */
export async function keepCurrentStripePlan(db: SupabaseClient, stripe: Stripe, config: StripeBillingConfig, teamId: string): Promise<void> {
  const row = await readStripeTeamBilling(db, teamId);
  if (!row || !hasOpenStripeSubscription(row)) throw new Error('No open Stripe subscription');
  const current = await retrieveOwnedSubscription(stripe, config, row);
  if (current.cancel_at_period_end) {
    await stripe.subscriptions.update(current.id, { cancel_at_period_end: false });
  } else if (current.cancel_at != null) {
    await stripe.subscriptions.update(current.id, { cancel_at: '' });
  } else if (typeof current.schedule === 'object' && current.schedule && nextPlan(current.schedule, config)) {
    await stripe.subscriptionSchedules.release(current.schedule.id);
  } else {
    throw new Error('No scheduled change to undo');
  }
  await syncStripeSubscription(db, stripe, config, current.id);
}
