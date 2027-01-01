import type Stripe from 'stripe';
import { stripeBillingSummary } from '../account';
import { createStripeClient, type StripeBillingConfig } from '../config';
import type { StripeTeamBilling } from '../store';

jest.mock('../config', () => ({ ...jest.requireActual('../config'), createStripeClient: jest.fn() }));

const config: StripeBillingConfig = {
  secretKey: 'sk_test_example', webhookSecret: 'whsec_example', live: false,
  prices: { starter: 'price_starter', pro: 'price_pro', all_star: 'price_all_star' },
  portalConfiguration: 'bpc_example',
};
const row: StripeTeamBilling = {
  team_id: 'team', checkout_attempt_id: 'attempt', checkout_price_id: 'price_starter',
  checkout_started_at: '', checkout_session_id: null, stripe_customer_id: 'cus_team',
  stripe_subscription_id: 'sub_team', subscription_id: 'plan', stripe_status: 'active',
  current_period_end: '2030-01-01T00:00:00.000Z', cancel_at_period_end: false,
  sync_version: 1, updated_at: '',
};

function mockSubscription(cancelAt: number | null, cancelAtPeriodEnd: boolean): void {
  jest.mocked(createStripeClient).mockReturnValue({
    subscriptions: { retrieve: jest.fn().mockResolvedValue({
      customer: 'cus_team', metadata: { inninglink_team_id: 'team' }, livemode: false,
      cancel_at: cancelAt, cancel_at_period_end: cancelAtPeriodEnd, schedule: null,
    }) },
    invoices: { list: jest.fn().mockResolvedValue({ data: [] }) },
  } as unknown as Stripe);
}

test('preserves a custom cancellation date beyond the current billing period', async () => {
  const cancelAt = Date.parse('2030-03-01T00:00:00.000Z') / 1000;
  mockSubscription(cancelAt, false);
  await expect(stripeBillingSummary(config, row)).resolves.toMatchObject({
    periodEnd: row.current_period_end, cancelAt: '2030-03-01T00:00:00.000Z', cancelAtPeriodEnd: true,
  });
});

test('uses the billing period end for a cancellation without an explicit date', async () => {
  mockSubscription(null, true);
  await expect(stripeBillingSummary(config, row)).resolves.toMatchObject({
    cancelAt: row.current_period_end, cancelAtPeriodEnd: true,
  });
});

test('clears the stored cancellation date after Stripe removes the cancellation', async () => {
  mockSubscription(null, false);
  await expect(stripeBillingSummary(config, { ...row, cancel_at_period_end: true })).resolves.toMatchObject({
    cancelAt: null, cancelAtPeriodEnd: false,
  });
});
