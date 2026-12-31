import type { SupabaseClient } from '@supabase/supabase-js';
import { SubscriptionTier } from '@baseball/shared';
import { startStripePlanChange, stripeBillingAccountAction } from '../stripe-actions';
import { loadPlanChangeReview } from '../preview-change';
import { authorizeBilling } from '../authorize';
import { cancelInactiveStripeSubscription, cancelPendingCheckout, startTeamCheckout, StripeBillingConflict, teamPortalSession } from '@/lib/billing/stripe/checkout';
import { createStripeClient, stripeBillingConfig } from '@/lib/billing/stripe/config';
import { loadBilling } from '../load-billing';

jest.mock('../preview-change', () => ({ loadPlanChangeReview: jest.fn() }));
jest.mock('../authorize', () => ({ authorizeBilling: jest.fn() }));
jest.mock('@/lib/billing/stripe/checkout', () => ({
  ...jest.requireActual('@/lib/billing/stripe/checkout'), startTeamCheckout: jest.fn(), teamPortalSession: jest.fn(),
  cancelInactiveStripeSubscription: jest.fn(), cancelPendingCheckout: jest.fn(),
}));
jest.mock('../load-billing', () => ({ loadBilling: jest.fn() }));
jest.mock('@/lib/billing/stripe/config', () => ({
  stripeBillingConfig: jest.fn(), createStripeClient: jest.fn(), isStripeTeamTier: () => true,
}));

const db = {} as SupabaseClient;
const input = { teamId: '11111111-1111-4111-8111-111111111111', plan: SubscriptionTier.STARTER,
  period: 'monthly', players: false, understood: false, confirmation: 'a'.repeat(64) };

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(stripeBillingConfig).mockReturnValue({ live: false } as never);
  jest.mocked(createStripeClient).mockReturnValue({} as never);
});

test('a stale confirmation cannot open a Stripe session', async () => {
  jest.mocked(loadPlanChangeReview).mockResolvedValue({ ok: true, data: {
    stripeAction: true, kind: 'subscribe', confirmation: 'b'.repeat(64), to: { tier: SubscriptionTier.STARTER },
  } } as never);
  expect(await startStripePlanChange(db, 'actor', input)).toMatchObject({ ok: false, code: 'conflict' });
  expect(startTeamCheckout).not.toHaveBeenCalled();
});

test('read-only or unrelated users cannot create a Stripe checkout or portal', async () => {
  jest.mocked(loadPlanChangeReview).mockResolvedValue({ ok: false, code: 'not_found', error: 'Not found' });
  expect(await startStripePlanChange(db, 'other actor', input)).toMatchObject({ ok: false, code: 'not_found' });
  jest.mocked(authorizeBilling).mockResolvedValue({ ok: true, data: { readOnly: true } } as never);
  expect(await stripeBillingAccountAction(db, 'admin', { teamId: input.teamId, action: 'manage' })).toMatchObject({ ok: false, code: 'forbidden' });
  expect(startTeamCheckout).not.toHaveBeenCalled();
  expect(teamPortalSession).not.toHaveBeenCalled();
});

test('an ambiguous checkout cancellation reports an actionable conflict', async () => {
  jest.mocked(authorizeBilling).mockResolvedValue({ ok: true, data: { readOnly: false } } as never);
  jest.mocked(cancelPendingCheckout).mockRejectedValue(new StripeBillingConflict('Resume the same plan or cancel after 24 hours.'));
  await expect(stripeBillingAccountAction(db, 'actor', { teamId: input.teamId, action: 'cancel_checkout' })).resolves.toMatchObject({
    ok: false, code: 'conflict', error: 'Resume the same plan or cancel after 24 hours.',
  });
});

test('only an authorized confirmed inactive cancellation bypasses the paid-plan review', async () => {
  jest.mocked(authorizeBilling).mockResolvedValue({ ok: true, data: { readOnly: false } } as never);
  jest.mocked(loadBilling).mockResolvedValue({ ok: true, data: { state: { kind: 'free' }, stripe: { hasSubscription: true } } } as never);
  const request = { teamId: input.teamId, action: 'cancel_subscription' };
  await expect(stripeBillingAccountAction(db, 'actor', request)).resolves.toMatchObject({ ok: false, code: 'invalid' });
  expect(cancelInactiveStripeSubscription).not.toHaveBeenCalled();
  jest.mocked(cancelInactiveStripeSubscription).mockResolvedValue(null);
  await expect(stripeBillingAccountAction(db, 'actor', { ...request, confirmed: true })).resolves.toEqual({ ok: true, data: null });
  jest.mocked(loadBilling).mockResolvedValue({ ok: true, data: { state: { kind: 'stripe' }, stripe: { hasSubscription: true } } } as never);
  await expect(stripeBillingAccountAction(db, 'actor', { ...request, confirmed: true })).resolves.toMatchObject({ ok: false, code: 'conflict' });
  expect(cancelInactiveStripeSubscription).toHaveBeenCalledTimes(1);
});
