import type Stripe from 'stripe';
import type { SupabaseClient } from '@supabase/supabase-js';
import { SubscriptionTier } from '@baseball/shared';
import { startTeamCheckout } from '../checkout';
import { stripeBillingConfig } from '../config';
import { expireStripeCheckout, reserveStripeCheckout, storeCheckoutSession } from '../store';
import { syncStripeSubscription } from '../sync';

jest.mock('@/lib/auth/app-url', () => ({ resolveAppOrigin: () => 'http://localhost:3001' }));
jest.mock('../store', () => ({
  reserveStripeCheckout: jest.fn(), expireStripeCheckout: jest.fn(), storeCheckoutSession: jest.fn(),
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
