/** @jest-environment jsdom */
import { fireEvent, render, screen } from '@testing-library/react';
import { SubscriptionTier } from '@baseball/shared';
import { contactHref } from '@/lib/billing/format';
import { fakeDb, type FakeCall } from '@/lib/services/__tests__/fake-db';
import { loadBilling, type BillingState } from '@/lib/services/billing/load-billing';
import { loadPlanChangeReview } from '@/lib/services/billing/preview-change';
import { parseReviewQuery } from '@/lib/billing/review-link';
import { BillingPage } from '../BillingPage';

// Every review link the page shows, for each state, run through the real
// services: none may be "already the current plan", refused, or bounced back.

const TEAM_ID = '44444444-4444-4444-8444-444444444444';
const ORG_ID = '11111111-1111-4111-8111-111111111111';
const LEAGUE_ID = '55555555-5555-4555-8555-555555555555';
const RECORD_ID = '77777777-7777-4777-8777-777777777777';

interface Case {
  type: 'team' | 'organization';
  kind: BillingState['kind'];
  record?: { tier: string; status?: string; includes_player_pro?: boolean };
  /** The plan of the team's league, and whether it includes Player Pro. */
  league?: { tier: string; playerPro?: boolean };
  /** The tournament the team was made for, which gives it Starter. */
  tournament?: string;
  platformAdmin?: boolean;
  /** The links on the page over both periods. */
  links: number;
}

const both = (over: Omit<Case, 'type'>): Case[] => (['team', 'organization'] as const).map((type) => ({ type, ...over }));

const cases: Case[] = [
  ...both({ kind: 'free', links: 8 }),
  ...both({ kind: 'free', record: { tier: 'free' }, links: 8 }),
  ...both({ kind: 'free', platformAdmin: true, links: 8 }),
  ...both({ kind: 'managed', record: { tier: 'starter' }, links: 8 }),
  ...both({ kind: 'managed', record: { tier: 'pro' }, links: 8 }),
  // On a plan they aren't sold with, the links to other plans carry them.
  ...both({ kind: 'managed', record: { tier: 'pro', includes_player_pro: true }, links: 6 }),
  ...both({ kind: 'managed', record: { tier: 'all_star' }, links: 7 }),
  ...both({ kind: 'managed', record: { tier: 'all_star', includes_player_pro: true }, links: 7 }),
  ...both({ kind: 'trial', record: { tier: 'starter', status: 'trial' }, links: 8 }),
  ...both({ kind: 'trial', record: { tier: 'pro', status: 'trial' }, links: 8 }),
  ...both({ kind: 'trial', record: { tier: 'all_star', status: 'trial' }, links: 8 }),
  // A league plan at or above a plan leaves only what is above it, and ending the team's own.
  { type: 'team', kind: 'managed', record: { tier: 'pro' }, league: { tier: 'pro' }, links: 6 },
  { type: 'team', kind: 'managed', record: { tier: 'pro', includes_player_pro: true }, league: { tier: 'pro' }, links: 4 },
  { type: 'team', kind: 'managed', record: { tier: 'pro' }, league: { tier: 'starter' }, links: 6 },
  { type: 'team', kind: 'managed', record: { tier: 'all_star' }, league: { tier: 'all_star' }, links: 2 },
  { type: 'team', kind: 'managed', record: { tier: 'all_star', includes_player_pro: true }, league: { tier: 'all_star' }, links: 3 },
  { type: 'team', kind: 'managed', record: { tier: 'all_star' }, league: { tier: 'pro' }, links: 3 },
  { type: 'team', kind: 'managed', record: { tier: 'starter' }, league: { tier: 'starter' }, links: 8 },
  { type: 'team', kind: 'trial', record: { tier: 'pro', status: 'trial' }, league: { tier: 'pro' }, links: 4 },
  { type: 'team', kind: 'trial', record: { tier: 'all_star', status: 'trial' }, league: { tier: 'all_star' }, links: 0 },
  { type: 'team', kind: 'trial', record: { tier: 'all_star', status: 'trial' }, league: { tier: 'pro' }, links: 4 },
  { type: 'team', kind: 'trial', record: { tier: 'pro', status: 'trial', includes_player_pro: true }, league: { tier: 'pro' }, links: 2 },
  { type: 'team', kind: 'trial', record: { tier: 'pro', status: 'trial' }, league: { tier: 'starter' }, links: 6 },
  { type: 'team', kind: 'trial', record: { tier: 'starter', status: 'trial' }, league: { tier: 'starter' }, links: 6 },
  // Player Pro from another plan is never sold, whatever the state.
  { type: 'team', kind: 'free', league: { tier: 'free', playerPro: true }, links: 6 },
  { type: 'team', kind: 'free', record: { tier: 'free' }, league: { tier: 'free', playerPro: true }, links: 6 },
  { type: 'team', kind: 'managed', record: { tier: 'starter' }, league: { tier: 'free', playerPro: true }, links: 6 },
  { type: 'team', kind: 'managed', record: { tier: 'pro' }, league: { tier: 'free', playerPro: true }, links: 6 },
  { type: 'team', kind: 'managed', record: { tier: 'pro', includes_player_pro: true }, league: { tier: 'pro', playerPro: true }, links: 4 },
  { type: 'team', kind: 'managed', record: { tier: 'all_star' }, league: { tier: 'free', playerPro: true }, links: 6 },
  { type: 'team', kind: 'managed', record: { tier: 'all_star', includes_player_pro: true }, league: { tier: 'all_star', playerPro: true }, links: 3 },
  { type: 'team', kind: 'trial', record: { tier: 'pro', status: 'trial' }, league: { tier: 'free', playerPro: true }, links: 6 },
  { type: 'team', kind: 'trial', record: { tier: 'pro', status: 'trial', includes_player_pro: true }, league: { tier: 'free', playerPro: true }, links: 6 },
  { type: 'team', kind: 'held_back', record: { tier: 'free' }, league: { tier: 'pro', playerPro: true }, links: 1 },
  { type: 'team', kind: 'covered', league: { tier: 'starter' }, links: 6 },
  { type: 'team', kind: 'covered', league: { tier: 'starter', playerPro: true }, links: 4 },
  { type: 'team', kind: 'covered', league: { tier: 'pro' }, links: 4 },
  { type: 'team', kind: 'covered', league: { tier: 'all_star' }, links: 0 },
  // A tournament gives Starter, so only what is above it is sold.
  { type: 'team', kind: 'covered', tournament: 'July Cup', links: 6 },
  { type: 'team', kind: 'covered', record: { tier: 'free' }, tournament: 'July Cup', links: 6 },
  { type: 'team', kind: 'held_back', record: { tier: 'free' }, league: { tier: 'pro' }, tournament: 'July Cup', links: 1 },
  { type: 'team', kind: 'managed', record: { tier: 'pro' }, tournament: 'July Cup', links: 6 },
  { type: 'team', kind: 'managed', record: { tier: 'all_star' }, tournament: 'July Cup', links: 5 },
  { type: 'team', kind: 'trial', record: { tier: 'starter', status: 'trial' }, tournament: 'July Cup', links: 6 },
  { type: 'team', kind: 'held_back', record: { tier: 'free' }, league: { tier: 'pro' }, links: 1 },
  { type: 'team', kind: 'held_back', record: { tier: 'starter' }, league: { tier: 'pro' }, links: 0 },
];

function dbFor({ type, record, league, tournament, platformAdmin }: Case) {
  const tournamentDecides = tournament !== undefined && (!record || record.tier === 'free');
  const teamPlan = tournamentDecides
    ? { tier: 'starter', source_entity_type: 'tournament', source_name: tournament }
    : { tier: record?.tier ?? 'free', source_entity_type: record ? 'team' : null, source_name: record ? 'Hawks' : null };
  return fakeDb({
    'user_profiles.select': { data: { is_platform_admin: platformAdmin === true } },
    'teams.select': { data: { id: TEAM_ID, name: 'Hawks' } },
    'team_members.select': { data: platformAdmin ? null : { role: 'head_coach' } },
    'organization_staff.select': platformAdmin
      ? { data: null }
      : { data: { organizations: { id: ORG_ID, name: 'Valley', slug: 'valley' } } },
    'organizations.select': { data: { id: ORG_ID, name: 'Valley', slug: 'valley', auto_created: false } },
    'leagues.select': { data: [] },
    'subscriptions.select': (call: FakeCall) => {
      const row = { id: RECORD_ID, entity_type: type, team_id: TEAM_ID, organization_id: ORG_ID, status: 'active', updated_at: '2026-12-01T10:00:00+00:00', ...record };
      const matches = record !== undefined && call.filters.entity_type === type;
      // The league plan switch reads one row for this team; the billing page a list.
      if (typeof call.filters.team_id === 'string') return { data: matches ? row : null };
      return { data: matches ? [row] : [] };
    },
    'league_members.select': { data: league ? [{ league_id: LEAGUE_ID, leagues: { name: 'North' } }] : [] },
    'rpc.entity_plans': (call: FakeCall) =>
      (call.payload as { p_entity_type: string }).p_entity_type === 'team'
        ? { data: [{ entity_id: TEAM_ID, ...teamPlan }] }
        : { data: league ? [{ entity_id: LEAGUE_ID, tier: league.tier, source_entity_type: 'league', source_name: 'North' }] : [] },
    'tournaments.select': { data: tournament ? { name: tournament } : null },
    'rpc.entity_feature_covering_plans': {
      data: league?.playerPro ? [{ owner_type: 'league', owner_name: 'North', by_tier: false, by_addon: true }] : [],
    },
    'rpc.preview_plan_change': {
      data: {
        refusal: null,
        changes: [],
        kept: [],
        players_losing: 0,
        players_losing_now: 0,
        players_in_grace: 0,
        grace_until_earliest: null,
        grace_until_latest: null,
        players_billed: 0,
      },
    },
  }).db;
}

function shownLinks(): string[] {
  return screen
    .queryAllByRole('link')
    .map((link) => link.getAttribute('href') ?? '')
    .filter((href) => href.startsWith('/billing/change'));
}

beforeAll(() => {
  process.env.BILLING_PAGE_ENABLED = 'true';
});
afterAll(() => {
  delete process.env.BILLING_PAGE_ENABLED;
});

describe('the review links of a Billing page', () => {
  it.each(cases)('should all lead to a change that can be made: %j', async (scenario) => {
    const ref = { type: scenario.type, id: scenario.type === 'team' ? TEAM_ID : ORG_ID };
    const billing = await loadBilling(dbFor(scenario), 'actor-1', ref);
    if (!billing.ok) throw new Error(billing.error);
    expect(billing.data.state.kind).toBe(scenario.kind);

    render(<BillingPage data={billing.data} basePath="/billing" backHref="/back" backLabel="Back" />);
    const links = shownLinks();
    const yearly = screen.queryByRole('radio', { name: 'Yearly' });
    if (yearly) {
      fireEvent.click(yearly);
      links.push(...shownLinks());
    }
    const distinct = [...new Set(links)];
    expect(distinct).toHaveLength(scenario.links);

    for (const href of distinct) {
      const query = parseReviewQuery(Object.fromEntries(new URL(href, 'https://x.test').searchParams));
      expect(query).not.toBeNull();
      const review = await loadPlanChangeReview(dbFor(scenario), 'actor-1', { ...ref, ...query });
      expect(review).toMatchObject({ ok: true, data: { unavailable: null } });
      if (scenario.league?.playerPro) expect(review).toMatchObject({ data: { to: { playerProfiles: false } } });
    }
  });
});

describe('the contact link of a plan', () => {
  it('should ask about a league plan for an organization, and a team plan for a team', () => {
    expect(contactHref('organization', SubscriptionTier.PRO)).toBe('/contact?plan=league_pro');
    expect(contactHref('team', SubscriptionTier.PRO)).toBe('/contact?plan=pro');
  });

  it.each(['team', 'organization'] as const)('should name no plan for Free, for a %s', (owner) => {
    expect(contactHref(owner, SubscriptionTier.FREE)).toBe('/contact');
  });
});
