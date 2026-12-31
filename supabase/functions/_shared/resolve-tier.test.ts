// Run with: deno test supabase/functions/_shared/resolve-tier.test.ts
import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { resolveEffectiveTier, type TierClient } from './resolve-tier.ts';

type Plans = { team?: string; league?: string; organization?: string; tournamentOnly?: boolean };

/** A team in a league in an organization, with the given plans; `tournamentOnly` gives it a tournament-only entry. */
function stubClient(plans: Plans): TierClient {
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
      builder.maybeSingle = () => {
        if (table === 'league_members') return Promise.resolve({ data: { league_id: 'league-1' }, error: null });
        if (table === 'leagues') return Promise.resolve({ data: { organization_id: 'org-1' }, error: null });
        if (table === 'tournament_teams') {
          const found = plans.tournamentOnly && filters.team_id === 'team-1' && filters.is_tournament_only === true;
          return Promise.resolve({ data: found ? { tournament_id: 'tournament-1' } : null, error: null });
        }
        const tier = plans[filters.entity_type as 'team' | 'league' | 'organization'];
        return Promise.resolve({ data: tier ? { tier } : null, error: null });
      };
      return builder;
    },
  } as unknown as TierClient;
}

Deno.test("a team with no plan gets its league's organization plan", async () =>
  assertEquals(await resolveEffectiveTier(stubClient({ organization: 'pro' }), 'team-1'), 'pro'));

Deno.test('an enterprise organization plan reads as all_star', async () =>
  assertEquals(await resolveEffectiveTier(stubClient({ league: 'starter', organization: 'enterprise' }), 'team-1'), 'all_star'));

Deno.test("an All-Star league plan outranks a Pro organization's", async () =>
  assertEquals(await resolveEffectiveTier(stubClient({ league: 'all_star', organization: 'pro' }), 'team-1'), 'all_star'));

Deno.test("a league plan higher than its organization's is kept", async () =>
  assertEquals(await resolveEffectiveTier(stubClient({ league: 'pro', organization: 'starter' }), 'team-1'), 'pro'));

Deno.test("a team's own plan comes first", async () =>
  assertEquals(await resolveEffectiveTier(stubClient({ team: 'starter', organization: 'pro' }), 'team-1'), 'starter'));

Deno.test('a tournament-only team with no plan gets Starter', async () =>
  assertEquals(await resolveEffectiveTier(stubClient({ tournamentOnly: true }), 'team-1'), 'starter'));

Deno.test("a tournament-only team's own Free record does not lower it", async () =>
  assertEquals(await resolveEffectiveTier(stubClient({ team: 'free', tournamentOnly: true }), 'team-1'), 'starter'));

Deno.test("a tournament-only team's own higher plan wins", async () =>
  assertEquals(await resolveEffectiveTier(stubClient({ team: 'all_star', tournamentOnly: true }), 'team-1'), 'all_star'));
