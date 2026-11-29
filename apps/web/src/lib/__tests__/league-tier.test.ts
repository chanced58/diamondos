import type { SupabaseClient } from '@supabase/supabase-js';
import { SubscriptionTier } from '@baseball/shared';
import { canShowLeagueNav, resolveLeagueTier } from '../league-tier';

const LEAGUE_ID = '00000000-0000-0000-0000-000000000001';

function dbReturning(tier: string | null): SupabaseClient {
  const builder: Record<string, unknown> = {};
  for (const method of ['select', 'eq', 'in', 'limit']) builder[method] = () => builder;
  builder.maybeSingle = async () => ({ data: tier ? { tier } : null, error: null });
  return { from: () => builder } as unknown as SupabaseClient;
}

const throwingDb = {
  from: () => {
    throw new Error('boom');
  },
} as unknown as SupabaseClient;

describe('canShowLeagueNav', () => {
  it('shows league links for league staff with no team when the league is on Pro', () => {
    expect(canShowLeagueNav(undefined, SubscriptionTier.PRO)).toBe(true);
  });
  it('keeps league links for a Pro team in a league with no plan', () => {
    expect(canShowLeagueNav(SubscriptionTier.PRO, SubscriptionTier.FREE)).toBe(true);
  });
  it('hides them when neither plan has league management', () => {
    expect(canShowLeagueNav(SubscriptionTier.STARTER, SubscriptionTier.FREE)).toBe(false);
    expect(canShowLeagueNav(undefined, undefined)).toBe(false);
  });
});

describe('resolveLeagueTier', () => {
  it('returns the league subscription tier', async () => {
    expect(await resolveLeagueTier(dbReturning('pro'), LEAGUE_ID)).toBe(SubscriptionTier.PRO);
  });
  it('is free when the league has no subscription', async () => {
    expect(await resolveLeagueTier(dbReturning(null), LEAGUE_ID)).toBe(SubscriptionTier.FREE);
  });
  it('falls back to free when the subscription read throws', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await resolveLeagueTier(throwingDb, LEAGUE_ID)).toBe(SubscriptionTier.FREE);
  });
});
