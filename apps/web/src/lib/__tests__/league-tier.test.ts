import type { SupabaseClient } from '@supabase/supabase-js';
import { Feature, SubscriptionTier } from '@baseball/shared';
import { canShowLeagueNav, resolveLeagueTier, resolveOrganizationTier } from '../league-tier';

const LEAGUE_ID = '00000000-0000-0000-0000-000000000001';
const ORG_ID = '00000000-0000-0000-0000-000000000002';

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
  const withLeague: ReadonlySet<Feature> = new Set([Feature.LEAGUE_MANAGEMENT]);
  const without: ReadonlySet<Feature> = new Set([Feature.DIRECT_MESSAGES]);
  it('shows league links for league staff with no team when the league has league management', () => {
    expect(canShowLeagueNav(undefined, withLeague)).toBe(true);
  });
  it('keeps league links for a team with league management in a league without it', () => {
    expect(canShowLeagueNav(withLeague, without)).toBe(true);
  });
  it('lets either set grant it when the other is empty', () => {
    expect(canShowLeagueNav(new Set(), withLeague)).toBe(true);
    expect(canShowLeagueNav(withLeague, new Set())).toBe(true);
  });
  it('hides them when neither has league management', () => {
    expect(canShowLeagueNav(without, new Set())).toBe(false);
    expect(canShowLeagueNav(undefined, undefined)).toBe(false);
    expect(canShowLeagueNav(new Set(), new Set())).toBe(false);
  });
});

type Plans = { league?: string | null; organization?: string | null; organizationThrows?: boolean };

/** Answers leagues (the league's organization) and subscriptions by entity type. */
function planDb(plans: Plans): SupabaseClient {
  return {
    from: (table: string) => {
      const filters: Record<string, unknown> = {};
      const builder: Record<string, unknown> = {};
      builder.select = () => builder;
      builder.in = () => builder;
      builder.limit = () => builder;
      builder.eq = (column: string, value: unknown) => {
        filters[column] = value;
        return builder;
      };
      builder.maybeSingle = async () => {
        if (table === 'leagues') return { data: { organization_id: ORG_ID }, error: null };
        if (filters.entity_type === 'organization') {
          if (plans.organizationThrows) return { data: null, error: new Error('boom') };
          return { data: plans.organization ? { tier: plans.organization } : null, error: null };
        }
        return { data: plans.league ? { tier: plans.league } : null, error: null };
      };
      return builder;
    },
  } as unknown as SupabaseClient;
}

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
  it('takes the organization plan when it is higher than the league plan', async () => {
    expect(await resolveLeagueTier(planDb({ league: 'starter', organization: 'pro' }), LEAGUE_ID)).toBe(SubscriptionTier.PRO);
  });
  it('keeps a league plan higher than the organization plan', async () => {
    expect(await resolveLeagueTier(planDb({ league: 'pro', organization: null }), LEAGUE_ID)).toBe(SubscriptionTier.PRO);
  });
  it('gives a league with no plan its organization plan', async () => {
    expect(await resolveLeagueTier(planDb({ league: null, organization: 'starter' }), LEAGUE_ID)).toBe(SubscriptionTier.STARTER);
  });
  it('keeps the league plan when the organization read fails', async () => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await resolveLeagueTier(planDb({ league: 'starter', organizationThrows: true }), LEAGUE_ID)).toBe(
      SubscriptionTier.STARTER,
    );
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('organization'), expect.anything());
  });
  it('is free with neither plan', async () => {
    expect(await resolveLeagueTier(planDb({}), LEAGUE_ID)).toBe(SubscriptionTier.FREE);
  });
});

type OrganizationPlans = {
  organization?: string | null;
  leagues: Array<{ id: string; tier: string | null }>;
  leaguesError?: boolean;
};

/** Answers the organization's leagues (a list) and subscriptions by entity type and id. */
function organizationPlanDb(plans: OrganizationPlans): SupabaseClient {
  return {
    from: (table: string) => {
      const filters: Record<string, unknown> = {};
      const builder: Record<string, unknown> = {};
      builder.select = () => builder;
      builder.in = () => builder;
      builder.eq = (column: string, value: unknown) => {
        filters[column] = value;
        return builder;
      };
      builder.limit = () => {
        if (table === 'leagues') {
          return Promise.resolve(
            plans.leaguesError
              ? { data: null, error: new Error('boom') }
              : { data: plans.leagues.map((league) => ({ id: league.id })), error: null },
          );
        }
        return builder;
      };
      builder.maybeSingle = async () => {
        if (filters.entity_type === 'organization') {
          return { data: plans.organization ? { tier: plans.organization } : null, error: null };
        }
        const league = plans.leagues.find((candidate) => candidate.id === filters.league_id);
        return { data: league?.tier ? { tier: league.tier } : null, error: null };
      };
      return builder;
    },
  } as unknown as SupabaseClient;
}

describe('resolveOrganizationTier', () => {
  it('should return the organization plan', async () => {
    const db = organizationPlanDb({ organization: 'pro', leagues: [] });
    expect(await resolveOrganizationTier(db, ORG_ID)).toBe(SubscriptionTier.PRO);
  });

  it('should take a one-league organization plan from its league', async () => {
    const db = organizationPlanDb({ organization: null, leagues: [{ id: LEAGUE_ID, tier: 'pro' }] });
    expect(await resolveOrganizationTier(db, ORG_ID)).toBe(SubscriptionTier.PRO);
  });

  it('should not lend a multi-league organization its leagues plans', async () => {
    const db = organizationPlanDb({
      organization: null,
      leagues: [
        { id: LEAGUE_ID, tier: 'pro' },
        { id: '00000000-0000-0000-0000-000000000003', tier: 'pro' },
      ],
    });
    expect(await resolveOrganizationTier(db, ORG_ID)).toBe(SubscriptionTier.FREE);
  });

  it('should read free and log when the leagues read fails', async () => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const db = organizationPlanDb({ organization: null, leagues: [], leaguesError: true });
    expect(await resolveOrganizationTier(db, ORG_ID)).toBe(SubscriptionTier.FREE);
    expect(errorSpy).toHaveBeenCalled();
  });

  it('should read free and log when every read throws', async () => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await resolveOrganizationTier(throwingDb, ORG_ID)).toBe(SubscriptionTier.FREE);
    expect(errorSpy).toHaveBeenCalled();
  });
});
