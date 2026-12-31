import type { SupabaseClient } from '@supabase/supabase-js';
import { SubscriptionTier } from '@baseball/shared';
import { resolveTeamPlan, resolveTeamTier, toTier } from '../team-tier';

const TEAM_ID = '00000000-0000-0000-0000-000000000010';
const LEAGUE_ID = '00000000-0000-0000-0000-000000000001';
const ORG_ID = '00000000-0000-0000-0000-000000000002';

type Plans = { team?: string; league?: string; organization?: string; tournamentOnly?: boolean; noLeague?: boolean };

/** A team in a league in an organization, with the given plans; `tournamentOnly` gives it a tournament-only entry. */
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
        if (table === 'league_members') return { data: plans.noLeague ? null : { leagues: { id: LEAGUE_ID } }, error: null };
        if (table === 'leagues') return { data: { organization_id: ORG_ID }, error: null };
        if (table === 'tournament_teams') {
          const found = plans.tournamentOnly && filters.team_id === TEAM_ID && filters.is_tournament_only === true;
          return { data: found ? { tournament_id: 'tournament-1' } : null, error: null };
        }
        const tier = plans[filters.entity_type as 'team' | 'league' | 'organization'];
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

  it('gives a tournament-only team with no plan Starter', async () => {
    expect(await resolveTeamTier(teamDb({ tournamentOnly: true }), TEAM_ID)).toBe(SubscriptionTier.STARTER);
  });

  it("does not let a tournament-only team's own Free record lower it", async () => {
    expect(await resolveTeamTier(teamDb({ team: 'free', tournamentOnly: true }), TEAM_ID)).toBe(SubscriptionTier.STARTER);
  });

  it("keeps a tournament-only team's own higher plan", async () => {
    expect(await resolveTeamTier(teamDb({ team: 'all_star', tournamentOnly: true }), TEAM_ID)).toBe(SubscriptionTier.ALL_STAR);
  });
});

describe('resolveTeamPlan', () => {
  it('should say when the plan comes from the league', async () => {
    expect(await resolveTeamPlan(teamDb({ team: 'starter', league: 'pro' }), TEAM_ID)).toEqual({
      tier: SubscriptionTier.STARTER,
      fromLeague: false,
    });
    expect(await resolveTeamPlan(teamDb({ league: 'pro' }), TEAM_ID)).toEqual({
      tier: SubscriptionTier.PRO,
      fromLeague: true,
    });
    expect(await resolveTeamPlan(teamDb({ noLeague: true, tournamentOnly: true }), TEAM_ID)).toEqual({
      tier: SubscriptionTier.STARTER,
      fromLeague: false,
    });
    expect(await resolveTeamPlan(teamDb({}), TEAM_ID)).toEqual({ tier: SubscriptionTier.FREE, fromLeague: false });
  });
});

describe('toTier', () => {
  it('reads all_star, and enterprise as All-Star', () => {
    expect(toTier('all_star')).toBe(SubscriptionTier.ALL_STAR);
    expect(toTier('enterprise')).toBe(SubscriptionTier.ALL_STAR);
    expect(toTier('pro')).toBe(SubscriptionTier.PRO);
  });
});
