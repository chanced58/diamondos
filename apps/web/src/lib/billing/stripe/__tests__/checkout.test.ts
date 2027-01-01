import type Stripe from 'stripe';
import type { SupabaseClient } from '@supabase/supabase-js';
import { SubscriptionTier } from '@baseball/shared';
import { cancelInactiveStripeSubscription, cancelPendingCheckout, reconcileCheckoutReturn, startTeamCheckout, StripeBillingConflict, teamPortalSession } from '../checkout';
import { stripeBillingConfig } from '../config';
import { expireStripeCheckout, readStripeTeamBilling, reserveStripeCheckout, storeCheckoutSession } from '../store';
import { syncStripeSubscription } from '../sync';

jest.mock('@/lib/auth/app-url', () => ({ resolveAppOrigin: () => 'http://localhost:3001' }));
jest.mock('../store', () => ({
  ...jest.requireActual('../store'), reserveStripeCheckout: jest.fn(), expireStripeCheckout: jest.fn(), storeCheckoutSession: jest.fn(), readStripeTeamBilling: jest.fn(),
}));
jest.mock('../sync', () => ({ syncStripeSubscription: jest.fn() }));

const config = stripeBillingConfig({
  STRIPE_BILLING_ENABLED: 'true', STRIPE_MODE: 'test', STRIPE_SECRET_KEY: 'sk_test_example',
  STRIPE_WEBHOOK_SECRET: 'whsec_example', STRIPE_PORTAL_CONFIGURATION_ID: 'bpc_example',
  STRIPE_TEAM_STARTER_PRICE_ID: 'price_starter', STRIPE_TEAM_PRO_PRICE_ID: 'price_pro',
  STRIPE_TEAM_ALL_STAR_PRICE_ID: 'price_all_star', NEXT_PUBLIC_SUPABASE_URL: 'http://localhost:54321',
})!;
const db = {} as SupabaseClient;
const teamId = '11111111-1111-4111-8111-111111111111';
const attemptId = '22222222-2222-4222-8222-222222222222';
const row = {
  team_id: teamId, checkout_attempt_id: attemptId, checkout_price_id: 'price_starter',
  checkout_started_at: new Date().toISOString(), checkout_session_id: null,
  stripe_customer_id: 'cus_existing', stripe_subscription_id: null, subscription_id: null,
  stripe_status: 'checkout_pending', current_period_end: null, cancel_at_period_end: false,
  sync_version: 0, updated_at: '',
};

function clients(sessions: unknown[] = []) {
  const create = jest.fn().mockResolvedValue({ id: 'cs_test_example', url: 'https://checkout.stripe.com/example' });
  const list = jest.fn().mockImplementation(async function* () { yield* sessions; });
  const stripe = {
    prices: { retrieve: jest.fn().mockResolvedValue({
      id: 'price_starter', livemode: false, currency: 'usd', unit_amount: 399,
      recurring: { interval: 'month', interval_count: 1, usage_type: 'licensed' },
    }) },
    checkout: { sessions: { create, list } },
  } as unknown as Stripe;
  return { stripe, create, list };
}

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(reserveStripeCheckout).mockResolvedValue(row);
});

test('lost checkout response retries the same idempotency key and Stripe customer', async () => {
  const { stripe, create } = clients();
  jest.mocked(storeCheckoutSession).mockRejectedValueOnce(new Error('database unavailable'));
  await expect(startTeamCheckout(db, stripe, config, teamId, 'actor', SubscriptionTier.STARTER)).rejects.toThrow('database unavailable');
  await expect(startTeamCheckout(db, stripe, config, teamId, 'actor', SubscriptionTier.STARTER)).resolves.toContain('checkout.stripe.com');
  expect(create.mock.calls[0]).toEqual(create.mock.calls[1]);
  expect(create).toHaveBeenCalledWith(expect.objectContaining({ customer: 'cus_existing', client_reference_id: attemptId }),
    { idempotencyKey: `inninglink-team-checkout-${attemptId}` });
});

test('an old checkout reservation without a session can be safely replaced after checking Stripe', async () => {
  const { stripe, create, list } = clients();
  const old = { ...row, checkout_started_at: new Date(Date.now() - 25 * 3600000).toISOString() };
  jest.mocked(reserveStripeCheckout).mockResolvedValueOnce(old).mockResolvedValueOnce(row);
  await expect(startTeamCheckout(db, stripe, config, teamId, 'actor', SubscriptionTier.STARTER)).resolves.toContain('checkout.stripe.com');
  expect(list).toHaveBeenCalled();
  expect(expireStripeCheckout).toHaveBeenCalledWith(db, old);
  expect(create).toHaveBeenCalledTimes(1);
});

test('a lost completed checkout is reconciled before any new checkout is created', async () => {
  const { stripe, create } = clients([{
    client_reference_id: attemptId,
    metadata: { inninglink_team_id: teamId, inninglink_checkout_attempt_id: attemptId },
    status: 'complete', subscription: 'sub_existing',
  }]);
  jest.mocked(reserveStripeCheckout).mockResolvedValue({ ...row, checkout_started_at: new Date(Date.now() - 25 * 3600000).toISOString() });
  await expect(startTeamCheckout(db, stripe, config, teamId, 'actor', SubscriptionTier.STARTER)).resolves.toContain('checkout=success');
  expect(syncStripeSubscription).toHaveBeenCalledWith(db, stripe, config, 'sub_existing');
  expect(create).not.toHaveBeenCalled();
});

test('a definitively rejected checkout releases the reservation; ambiguous errors keep it', async () => {
  const { stripe, create } = clients();
  create.mockRejectedValueOnce({ type: 'StripeInvalidRequestError', code: 'invalid_request', param: 'line_items' });
  await expect(startTeamCheckout(db, stripe, config, teamId, 'actor', SubscriptionTier.STARTER)).rejects.toBeInstanceOf(StripeBillingConflict);
  expect(expireStripeCheckout).toHaveBeenCalledWith(db, row, false);
  jest.mocked(expireStripeCheckout).mockClear();
  create.mockRejectedValueOnce({ type: 'StripeConnectionError' });
  await expect(startTeamCheckout(db, stripe, config, teamId, 'actor', SubscriptionTier.STARTER)).rejects.toMatchObject({ type: 'StripeConnectionError' });
  expect(expireStripeCheckout).not.toHaveBeenCalled();
});

test('a deleted customer is forgotten and a new attempt omits that customer', async () => {
  const { stripe, create } = clients();
  stripe.customers = { retrieve: jest.fn().mockResolvedValue({ deleted: true }) } as unknown as Stripe['customers'];
  create.mockRejectedValueOnce({ type: 'StripeInvalidRequestError', code: 'resource_missing', param: 'customer' });
  const replacement = { ...row, stripe_customer_id: null, checkout_attempt_id: 'new-attempt' };
  jest.mocked(reserveStripeCheckout).mockResolvedValueOnce(row).mockResolvedValueOnce(replacement);
  await expect(startTeamCheckout(db, stripe, config, teamId, 'actor', SubscriptionTier.STARTER)).resolves.toContain('checkout.stripe.com');
  expect(expireStripeCheckout).toHaveBeenCalledWith(db, row, true);
  expect(create).toHaveBeenLastCalledWith(expect.objectContaining({ customer: undefined, client_reference_id: 'new-attempt' }),
    { idempotencyKey: 'inninglink-team-checkout-new-attempt' });
});

test('canceling an ambiguous reservation explains the conflict', async () => {
  const { stripe } = clients();
  jest.mocked(readStripeTeamBilling).mockResolvedValue(row);
  await expect(cancelPendingCheckout(db, stripe, config, teamId)).rejects.toThrow('Resume the same plan');
  expect(expireStripeCheckout).not.toHaveBeenCalled();
});

test('a checkout return reconciles the completed stored attempt', async () => {
  const { stripe } = clients([{ status: 'complete', livemode: false, subscription: 'sub_test',
    client_reference_id: attemptId, metadata: { inninglink_team_id: teamId, inninglink_checkout_attempt_id: attemptId } }]);
  jest.mocked(readStripeTeamBilling).mockResolvedValue(row);
  await reconcileCheckoutReturn(db, stripe, config, teamId);
  expect(syncStripeSubscription).toHaveBeenCalledWith(db, stripe, config, 'sub_test');
});

test('a checkout return refresh also reconciles an incomplete subscription after its payment succeeds', async () => {
  const { stripe } = clients();
  jest.mocked(readStripeTeamBilling).mockResolvedValue({ ...row, stripe_subscription_id: 'sub_test', stripe_status: 'incomplete' });
  await reconcileCheckoutReturn(db, stripe, config, teamId);
  expect(syncStripeSubscription).toHaveBeenCalledWith(db, stripe, config, 'sub_test');
});

test('scheduled changes block another portal flow before Stripe is called', async () => {
  const { stripe } = clients();
  jest.mocked(readStripeTeamBilling).mockResolvedValue({ ...row, stripe_subscription_id: 'sub_test', stripe_status: 'active' });
  stripe.subscriptions = { retrieve: jest.fn().mockResolvedValue({ customer: row.stripe_customer_id,
    metadata: { inninglink_team_id: teamId, inninglink_checkout_attempt_id: attemptId }, livemode: false, cancel_at_period_end: true }) } as unknown as Stripe['subscriptions'];
  await expect(teamPortalSession(db, stripe, config, teamId, SubscriptionTier.FREE)).rejects.toThrow('scheduled change');
});

test('an unpaid subscription can be terminated immediately without a plan purchase', async () => {
  const { stripe } = clients();
  const cancel = jest.fn().mockResolvedValue({});
  jest.mocked(readStripeTeamBilling).mockResolvedValue({ ...row, stripe_subscription_id: 'sub_test', stripe_status: 'unpaid' });
  stripe.subscriptions = { retrieve: jest.fn().mockResolvedValue({ id: 'sub_test', customer: row.stripe_customer_id,
    metadata: { inninglink_team_id: teamId, inninglink_checkout_attempt_id: attemptId }, livemode: false, status: 'unpaid' }), cancel } as unknown as Stripe['subscriptions'];
  await expect(cancelInactiveStripeSubscription(db, stripe, config, teamId)).resolves.toBeNull();
  expect(cancel).toHaveBeenCalledWith('sub_test', { invoice_now: false, prorate: false });
  expect(syncStripeSubscription).toHaveBeenCalledWith(db, stripe, config, 'sub_test');
});
