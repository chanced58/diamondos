import type { SupabaseClient } from '@supabase/supabase-js';
import { SubscriptionTier } from '@baseball/shared';
import { startStripePlanChange, stripeBillingAccountAction } from '../stripe-actions';
import { loadPlanChangeReview } from '../preview-change';
import { authorizeBilling } from '../authorize';
import { startTeamCheckout, teamPortalSession } from '@/lib/billing/stripe/checkout';
import { createStripeClient, stripeBillingConfig } from '@/lib/billing/stripe/config';

jest.mock('../preview-change', () => ({ loadPlanChangeReview: jest.fn() }));
jest.mock('../authorize', () => ({ authorizeBilling: jest.fn() }));
jest.mock('@/lib/billing/stripe/checkout', () => ({ startTeamCheckout: jest.fn(), teamPortalSession: jest.fn() }));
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
