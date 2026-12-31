import type { SupabaseClient } from '@supabase/supabase-js';
import { SubscriptionTier } from '@baseball/shared';
import { resolveTeamTier, toTier } from '../team-tier';

const TEAM_ID = '00000000-0000-0000-0000-000000000010';
const LEAGUE_ID = '00000000-0000-0000-0000-000000000001';
const ORG_ID = '00000000-0000-0000-0000-000000000002';

type Plans = { team?: string; league?: string; organization?: string };

/** A team in a league in an organization, with the given plans. */
function teamDb(plans: Plans): SupabaseClient {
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
        if (table === 'league_members') return { data: { leagues: { id: LEAGUE_ID } }, error: null };
        if (table === 'leagues') return { data: { organization_id: ORG_ID }, error: null };
        const tier = plans[filters.entity_type as keyof Plans];
        return { data: tier ? { tier } : null, error: null };
      };
      return builder;
    },
  } as unknown as SupabaseClient;
}

describe('resolveTeamTier', () => {
  it("keeps a team's own plan ahead of its league's", async () => {
    expect(await resolveTeamTier(teamDb({ team: 'starter', organization: 'pro' }), TEAM_ID)).toBe(SubscriptionTier.STARTER);
  });

  it("gives a team with no plan its organization's plan through its league", async () => {
    expect(await resolveTeamTier(teamDb({ organization: 'pro' }), TEAM_ID)).toBe(SubscriptionTier.PRO);
  });

  it("gives a team the higher of its league's and organization's plans", async () => {
    expect(await resolveTeamTier(teamDb({ league: 'pro', organization: 'starter' }), TEAM_ID)).toBe(SubscriptionTier.PRO);
  });

  it('is free with no plans anywhere', async () => {
    expect(await resolveTeamTier(teamDb({}), TEAM_ID)).toBe(SubscriptionTier.FREE);
  });
});

describe('toTier', () => {
  it('reads all_star, and enterprise as All-Star', () => {
    expect(toTier('all_star')).toBe(SubscriptionTier.ALL_STAR);
    expect(toTier('enterprise')).toBe(SubscriptionTier.ALL_STAR);
    expect(toTier('pro')).toBe(SubscriptionTier.PRO);
  });
});
