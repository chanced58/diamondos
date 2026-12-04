import {
  appliedLeagueTier,
  higherTier,
  isPaidPlan,
  needsOrganizationPlan,
} from '../subscription-plan';
import { setPlanInputSchema } from '../../validation/subscription-plan';

const ENTITY_ID = '11111111-1111-4111-8111-111111111111';

describe('isPaidPlan', () => {
  it('counts a paid tier that is active or on trial', () => {
    expect(isPaidPlan({ tier: 'pro', status: 'active' })).toBe(true);
    expect(isPaidPlan({ tier: 'starter', status: 'trial' })).toBe(true);
  });

  it('does not count free, past due, cancelled or missing plans', () => {
    expect(isPaidPlan({ tier: 'free', status: 'active' })).toBe(false);
    expect(isPaidPlan({ tier: 'pro', status: 'past_due' })).toBe(false);
    expect(isPaidPlan({ tier: 'pro', status: 'cancelled' })).toBe(false);
    expect(isPaidPlan(null)).toBe(false);
  });
});

describe('higherTier', () => {
  it('returns the higher of two tiers', () => {
    expect(higherTier('starter', 'pro')).toBe('pro');
    expect(higherTier('enterprise', 'pro')).toBe('enterprise');
    expect(higherTier('free', 'free')).toBe('free');
  });
});

describe('appliedLeagueTier', () => {
  it('takes the organization plan when it is higher', () => {
    expect(appliedLeagueTier({ tier: 'starter', status: 'active' }, { tier: 'pro', status: 'active' })).toBe('pro');
  });

  it('takes the league plan when it is higher', () => {
    expect(appliedLeagueTier({ tier: 'pro', status: 'active' }, { tier: 'starter', status: 'active' })).toBe('pro');
  });

  it('ignores an organization plan that is past due', () => {
    expect(appliedLeagueTier(null, { tier: 'pro', status: 'past_due' })).toBe('free');
  });

  it('is free with no plans', () => {
    expect(appliedLeagueTier(null, null)).toBe('free');
  });
});

describe('needsOrganizationPlan', () => {
  const paid = { tier: 'pro', status: 'active' } as const;

  it('flags a paid league in an unpaid organization with several leagues', () => {
    expect(needsOrganizationPlan(2, null, [paid, null])).toBe(true);
  });

  it('does not flag a single-league organization', () => {
    expect(needsOrganizationPlan(1, null, [paid])).toBe(false);
  });

  it('does not flag when the organization is paid', () => {
    expect(needsOrganizationPlan(2, { tier: 'starter', status: 'active' }, [paid, null])).toBe(false);
  });

  it('does not flag when no league is paid', () => {
    expect(needsOrganizationPlan(2, null, [{ tier: 'free', status: 'active' }, null])).toBe(false);
  });
});

describe('setPlanInputSchema', () => {
  it('refuses a player plan', () => {
    expect(setPlanInputSchema.safeParse({ entityType: 'player', entityId: ENTITY_ID, tier: 'pro', status: 'active' }).success).toBe(false);
  });

  it('accepts an organization on an enterprise trial', () => {
    expect(
      setPlanInputSchema.safeParse({ entityType: 'organization', entityId: ENTITY_ID, tier: 'enterprise', status: 'trial' }).success,
    ).toBe(true);
  });

  it('refuses a negative price', () => {
    expect(
      setPlanInputSchema.safeParse({
        entityType: 'league',
        entityId: ENTITY_ID,
        tier: 'pro',
        status: 'active',
        details: { monthlyPriceCents: -1 },
      }).success,
    ).toBe(false);
  });
});
