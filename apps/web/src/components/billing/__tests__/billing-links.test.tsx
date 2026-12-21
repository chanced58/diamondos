/** @jest-environment jsdom */
import { fireEvent, render, screen } from '@testing-library/react';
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

interface Case {
  type: 'team' | 'organization';
  kind: BillingState['kind'];
  record?: { tier: string; status?: string; includes_player_pro?: boolean };
  /** The plan of the team's league, and whether it includes Player Pro. */
  league?: { tier: string; playerPro?: boolean };
  platformAdmin?: boolean;
  /** The links on the page over both periods. */
  links: number;
}

const both = (over: Omit<Case, 'type'>): Case[] => (['team', 'organization'] as const).map((type) => ({ type, ...over }));

const cases: Case[] = [
  ...both({ kind: 'free', links: 6 }),
  ...both({ kind: 'free', record: { tier: 'free' }, links: 6 }),
  ...both({ kind: 'free', platformAdmin: true, links: 6 }),
  ...both({ kind: 'managed', record: { tier: 'starter' }, links: 6 }),
  ...both({ kind: 'managed', record: { tier: 'pro' }, links: 5 }),
  ...both({ kind: 'managed', record: { tier: 'pro', includes_player_pro: true }, links: 5 }),
  ...both({ kind: 'trial', record: { tier: 'starter', status: 'trial' }, links: 6 }),
  ...both({ kind: 'trial', record: { tier: 'pro', status: 'trial' }, links: 6 }),
  { type: 'team', kind: 'managed', record: { tier: 'pro' }, league: { tier: 'pro' }, links: 5 },
  { type: 'team', kind: 'covered', league: { tier: 'starter' }, links: 4 },
  { type: 'team', kind: 'covered', league: { tier: 'starter', playerPro: true }, links: 2 },
  { type: 'team', kind: 'covered', league: { tier: 'pro' }, links: 0 },
  { type: 'team', kind: 'held_back', record: { tier: 'free' }, league: { tier: 'pro' }, links: 1 },
  { type: 'team', kind: 'held_back', record: { tier: 'starter' }, league: { tier: 'pro' }, links: 0 },
];

function dbFor({ type, record, league, platformAdmin }: Case) {
  return fakeDb({
    'user_profiles.select': { data: { is_platform_admin: platformAdmin === true } },
    'teams.select': { data: { id: TEAM_ID, name: 'Hawks' } },
    'team_members.select': { data: platformAdmin ? null : { role: 'head_coach' } },
    'organization_staff.select': platformAdmin
      ? { data: null }
      : { data: { organizations: { id: ORG_ID, name: 'Valley', slug: 'valley' } } },
    'organizations.select': { data: { id: ORG_ID, name: 'Valley', slug: 'valley', auto_created: false } },
    'leagues.select': { data: [] },
    'subscriptions.select': (call: FakeCall) =>
      record && call.filters.entity_type === type
        ? { data: [{ entity_type: type, team_id: TEAM_ID, organization_id: ORG_ID, status: 'active', ...record }] }
        : { data: [] },
    'league_members.select': { data: league ? [{ league_id: LEAGUE_ID, leagues: { name: 'North' } }] : [] },
    'rpc.entity_plans': {
      data: league ? [{ entity_id: LEAGUE_ID, tier: league.tier, source_entity_type: 'league', source_name: 'North' }] : [],
    },
    'rpc.entity_feature_covering_plans': {
      data: league?.playerPro ? [{ owner_name: 'North', by_tier: false, by_addon: true }] : [],
    },
    'rpc.preview_plan_change': { data: { refusal: null, changes: [], kept: [], players_losing: 0 } },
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
    }
  });
});
