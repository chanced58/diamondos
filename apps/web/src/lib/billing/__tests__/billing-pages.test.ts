import { SubscriptionTier } from '@baseball/shared';
import type { SupabaseClient } from '@supabase/supabase-js';
import { billingPageData, reviewPageData, showBillingCard } from '../billing-pages';
import { parseReviewQuery } from '../review-link';

const mockLoadBilling = jest.fn();
const mockLoadReview = jest.fn();
const mockAuthorize = jest.fn();
jest.mock('@/lib/services/billing/load-billing', () => ({ loadBilling: (...a: unknown[]) => mockLoadBilling(...a) }));
jest.mock('@/lib/services/billing/preview-change', () => ({ loadPlanChangeReview: (...a: unknown[]) => mockLoadReview(...a) }));
jest.mock('@/lib/services/billing/authorize', () => ({ authorizeBilling: (...a: unknown[]) => mockAuthorize(...a) }));
jest.mock('@/lib/supabase/server', () => ({ createServerClient: jest.fn() }));
jest.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NOT_FOUND');
  },
  redirect: (href: string) => {
    throw new Error(`REDIRECT ${href}`);
  },
}));

const db = {} as SupabaseClient;
const viewer = { db, userId: 'user-1' };
const ref = { type: 'team', id: 'team-1' } as const;
const refusal = (code: string) => ({ ok: false, code, error: `${code} message` });
const query = { plan: 'pro', period: 'yearly', players: 'on' };
const load = (searchParams: Record<string, string | string[] | undefined> = query) =>
  reviewPageData(viewer, ref, searchParams, '/billing');

beforeEach(() => jest.clearAllMocks());
afterEach(() => {
  delete process.env.BILLING_PAGE_ENABLED;
});

describe('parseReviewQuery', () => {
  it('should read plan, period and players', () => {
    expect(parseReviewQuery(query)).toEqual({ plan: SubscriptionTier.PRO, period: 'yearly', players: true });
    expect(parseReviewQuery({ ...query, players: 'off' })?.players).toBe(false);
    expect(parseReviewQuery({ ...query, players: 'yes' })?.players).toBeNull();
    expect(parseReviewQuery({ plan: 'pro', period: 'yearly' })?.players).toBeNull();
  });

  it.each([
    [{}],
    [{ period: 'monthly' }],
    [{ plan: 'pro' }],
    [{ plan: 'enterprise', period: 'monthly' }],
    [{ plan: 'pro', period: 'weekly' }],
    [{ plan: ['pro', 'free'], period: 'monthly' }],
  ])('should refuse %j', (searchParams) => {
    expect(parseReviewQuery(searchParams)).toBeNull();
  });
});

describe('billingPageData', () => {
  it.each(['not_found', 'forbidden', 'invalid'])('should answer 404 on %s', async (code) => {
    mockLoadBilling.mockResolvedValue(refusal(code));
    await expect(billingPageData(viewer, ref)).rejects.toThrow('NOT_FOUND');
  });

  it('should throw on a failure instead of rendering an empty page', async () => {
    mockLoadBilling.mockResolvedValue(refusal('failed'));
    await expect(billingPageData(viewer, ref)).rejects.toThrow('failed message');
  });
});

describe('reviewPageData', () => {
  it('should pass the change to the service', async () => {
    mockLoadReview.mockResolvedValue({ ok: true, data: { kind: 'upgrade' } });
    await expect(load()).resolves.toEqual({ kind: 'upgrade' });
    expect(mockLoadReview).toHaveBeenCalledWith(db, 'user-1', { ...ref, plan: 'pro', period: 'yearly', players: true });
    expect(mockLoadBilling).not.toHaveBeenCalled();
  });

  it('should keep the current player profiles when the link does not say', async () => {
    mockLoadBilling.mockResolvedValue({ ok: true, data: { current: { playerProfiles: true } } });
    mockLoadReview.mockResolvedValue({ ok: true, data: {} });
    await load({ ...query, players: 'maybe' });
    expect(mockLoadReview.mock.calls[0][2]).toMatchObject({ players: true });
  });

  it.each(['team', 'organization'] as const)('should not tell a refused %s viewer a bad link from an unknown page', async (type) => {
    mockLoadBilling.mockResolvedValue(refusal('not_found'));
    await expect(reviewPageData(viewer, { type, id: 'x' }, { plan: 'nope' }, '/billing')).rejects.toThrow('NOT_FOUND');
    expect(mockLoadBilling).toHaveBeenCalledWith(db, 'user-1', { type, id: 'x' });
  });

  it('should go back to billing for a missing or unknown plan', async () => {
    mockLoadBilling.mockResolvedValue({ ok: true, data: {} });
    await expect(load({})).rejects.toThrow('REDIRECT /billing');
    expect(mockLoadReview).not.toHaveBeenCalled();
  });

  it.each([
    ['invalid', 'REDIRECT /billing'],
    ['conflict', 'REDIRECT /billing'],
    ['not_found', 'NOT_FOUND'],
    ['forbidden', 'NOT_FOUND'],
    ['failed', 'failed message'],
  ])('should answer %s with %s', async (code, outcome) => {
    mockLoadReview.mockResolvedValue(refusal(code));
    await expect(load()).rejects.toThrow(outcome);
  });
});

describe('showBillingCard', () => {
  it('should show only while billing is open and the viewer may use it', async () => {
    mockAuthorize.mockResolvedValue({ ok: true, data: {} });
    await expect(showBillingCard(db, 'user-1', 'team-1')).resolves.toBe(false);
    process.env.BILLING_PAGE_ENABLED = 'true';
    await expect(showBillingCard(db, 'user-1', 'team-1')).resolves.toBe(true);
    mockAuthorize.mockResolvedValue(refusal('not_found'));
    await expect(showBillingCard(db, 'user-1', 'team-1')).resolves.toBe(false);
  });

  it('should be left out, not thrown, when the check fails', async () => {
    process.env.BILLING_PAGE_ENABLED = 'true';
    const logged = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockAuthorize.mockRejectedValue(new Error('down'));
    await expect(showBillingCard(db, 'user-1', 'team-1')).resolves.toBe(false);
    expect(logged).toHaveBeenCalled();
    logged.mockRestore();
  });
});
