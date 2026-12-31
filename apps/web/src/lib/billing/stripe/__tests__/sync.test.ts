import type Stripe from 'stripe';
import type { SupabaseClient } from '@supabase/supabase-js';
import { SubscriptionTier } from '@baseball/shared';
import { stripeBillingConfig } from '../config';
import { readStripeCustomerBilling, readStripeTeamBilling } from '../store';
import { handleStripeEvent, syncStripeSubscription } from '../sync';

jest.mock('../store', () => ({ ...jest.requireActual('../store'), readStripeTeamBilling: jest.fn(), readStripeCustomerBilling: jest.fn(), expireStripeCheckout: jest.fn() }));
const readBilling = jest.mocked(readStripeTeamBilling);
const config = stripeBillingConfig({
  STRIPE_BILLING_ENABLED: 'true', STRIPE_MODE: 'test', STRIPE_SECRET_KEY: 'sk_test_example',
  STRIPE_WEBHOOK_SECRET: 'whsec_example', STRIPE_PORTAL_CONFIGURATION_ID: 'bpc_example',
  STRIPE_TEAM_STARTER_PRICE_ID: 'price_starter', STRIPE_TEAM_PRO_PRICE_ID: 'price_pro',
  STRIPE_TEAM_ALL_STAR_PRICE_ID: 'price_all_star', NEXT_PUBLIC_SUPABASE_URL: 'http://localhost:54321',
})!;
const teamId = '11111111-1111-4111-8111-111111111111';
const attemptId = '22222222-2222-4222-8222-222222222222';
const row = {
  team_id: teamId, checkout_attempt_id: attemptId, checkout_price_id: 'price_pro',
  checkout_started_at: '', checkout_session_id: 'cs_test', stripe_customer_id: null,
  stripe_subscription_id: null, subscription_id: null, stripe_status: 'checkout_pending',
  current_period_end: null, cancel_at_period_end: false, sync_version: 1, updated_at: '',
};
const subscription = {
  id: 'sub_example', customer: 'cus_example', livemode: false, status: 'active', cancel_at_period_end: false,
  metadata: { inninglink_team_id: teamId, inninglink_checkout_attempt_id: attemptId },
  latest_invoice: { status: 'paid' }, pending_update: null,
  items: { has_more: false, data: [{
    quantity: 1, current_period_end: 1893456000,
    price: { id: 'price_pro', livemode: false, currency: 'usd', unit_amount: 599,
      recurring: { interval: 'month', interval_count: 1, usage_type: 'licensed' } },
  }] },
};

function clients(current: unknown = subscription) {
  const retrieve = jest.fn().mockResolvedValue(current);
  const rpc = jest.fn().mockResolvedValue({ data: 'applied', error: null });
  return { retrieve, rpc, stripe: { subscriptions: { retrieve } } as unknown as Stripe, db: { rpc } as unknown as SupabaseClient };
}

beforeEach(() => { jest.resetAllMocks(); readBilling.mockResolvedValue(row); });

test('synchronizes a known team subscription only after checking its Stripe price and invoice', async () => {
  const { stripe, db, rpc } = clients();
  await syncStripeSubscription(db, stripe, config, subscription.id);
  expect(rpc).toHaveBeenCalledWith('apply_stripe_team_subscription', expect.objectContaining({
    p_team_id: teamId, p_attempt_id: attemptId, p_tier: 'pro', p_paid: true,
    p_expected_version: 1, p_monthly_price_cents: 599,
  }));
});

test('does not grant a paid plan before Stripe confirms the invoice', async () => {
  const { stripe, db, rpc } = clients({ ...subscription, latest_invoice: { status: 'open' } });
  await syncStripeSubscription(db, stripe, config, subscription.id);
  expect(rpc).toHaveBeenCalledWith('apply_stripe_team_subscription', expect.objectContaining({ p_paid: false }));
});

test('ignores standalone payment links and obsolete checkout attempts', async () => {
  const unrelated = clients({ ...subscription, metadata: {} });
  await syncStripeSubscription(unrelated.db, unrelated.stripe, config, subscription.id);
  expect(unrelated.rpc).not.toHaveBeenCalled();

  const stale = clients();
  readBilling.mockResolvedValue({ ...row, checkout_attempt_id: teamId });
  await syncStripeSubscription(stale.db, stale.stripe, config, subscription.id);
  expect(stale.rpc).not.toHaveBeenCalled();
});

test('refetches Stripe state if another delivery wins the database version race', async () => {
  const { stripe, db, rpc, retrieve } = clients();
  rpc.mockResolvedValueOnce({ data: 'retry', error: null });
  readBilling.mockResolvedValueOnce(row).mockResolvedValueOnce({ ...row, sync_version: 2 });
  await syncStripeSubscription(db, stripe, config, subscription.id);
  expect(retrieve).toHaveBeenCalledTimes(3);
  expect(rpc).toHaveBeenLastCalledWith('apply_stripe_team_subscription', expect.objectContaining({ p_expected_version: 2 }));
});

test('rejects the wrong event mode before any external request', async () => {
  const { stripe, db, rpc, retrieve } = clients();
  await expect(handleStripeEvent(db, stripe, config, { livemode: true } as Stripe.Event)).rejects.toThrow('mode');
  expect(rpc).not.toHaveBeenCalled();
  expect(retrieve).not.toHaveBeenCalled();
});

test('cancellation still closes access when the old price is unknown', async () => {
  readBilling.mockResolvedValue({ ...row, stripe_subscription_id: subscription.id, stripe_status: 'active' });
  const { stripe, db, rpc } = clients({ ...subscription, status: 'canceled', items: { data: [] } });
  await syncStripeSubscription(db, stripe, config, subscription.id);
  expect(rpc).toHaveBeenCalledWith('apply_stripe_team_subscription', expect.objectContaining({
    p_stripe_status: 'canceled', p_tier: null, p_monthly_price_cents: null,
  }));
});

test('a retired price renewal keeps its actual amount and tier', async () => {
  readBilling.mockResolvedValue({ ...row, stripe_subscription_id: subscription.id, stripe_status: 'active' });
  const { stripe, db, rpc } = clients({ ...subscription, items: { has_more: false, data: [{
    ...subscription.items.data[0], price: { ...subscription.items.data[0].price, id: 'price_old', unit_amount: 499 },
  }] } });
  await syncStripeSubscription(db, stripe, { ...config, retiredPrices: { price_old: SubscriptionTier.PRO } }, subscription.id);
  expect(rpc).toHaveBeenCalledWith('apply_stripe_team_subscription', expect.objectContaining({ p_tier: 'pro', p_monthly_price_cents: 499 }));
});

test('customer default update changes the owned subscription payment method', async () => {
  jest.mocked(readStripeCustomerBilling).mockResolvedValue({ ...row, stripe_subscription_id: subscription.id, stripe_status: 'past_due' });
  const update = jest.fn().mockResolvedValue({});
  const customer = { id: subscription.customer, livemode: false, invoice_settings: { default_payment_method: 'pm_new' } };
  const stripe = { customers: { retrieve: jest.fn().mockResolvedValue(customer) }, subscriptions: {
    retrieve: jest.fn().mockResolvedValue({ ...subscription, default_payment_method: 'pm_old' }), update,
  } } as unknown as Stripe;
  const event = { type: 'customer.updated', livemode: false, data: {
    object: customer, previous_attributes: { invoice_settings: { default_payment_method: 'pm_old' } },
  } } as unknown as Stripe.Event;
  await handleStripeEvent({} as SupabaseClient, stripe, config, event);
  expect(update).toHaveBeenCalledWith(subscription.id, { default_payment_method: 'pm_new' });
});
