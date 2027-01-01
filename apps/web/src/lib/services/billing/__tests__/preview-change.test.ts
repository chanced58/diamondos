import { FEATURE_CATALOG, Feature } from '@baseball/shared';
import { CORE_INCLUDED } from '@/lib/pricing/pricing-plans';
import { reportError } from '@/lib/errors/report-error';
import { fakeDb, type FakeCall, type FakeResult, type FakeResultFor } from '../../__tests__/fake-db';
import { loadPlanChangeReview, type PlanChangeReviewData } from '../preview-change';
import { applyLeaguePlan } from '../use-league-plan';

jest.mock('@/lib/errors/report-error', () => ({ reportError: jest.fn() }));

const TEAM_ID = '44444444-4444-4444-8444-444444444444';
const ORG_ID = '11111111-1111-4111-8111-111111111111';
const LEAGUE_A = '55555555-5555-4555-8555-555555555555';
const LEAGUE_B = '66666666-6666-4666-8666-666666666666';
const ACTOR = 'actor-1';
const RECORD_ID = '77777777-7777-4777-8777-777777777777';
const RECORD_UPDATED_AT = '2026-12-01T10:00:00.123456+00:00';

const CORE_LABELS = CORE_INCLUDED.map((item) => item.label);
const labelOf = (feature: Feature) => FEATURE_CATALOG.find((entry) => entry.key === feature)?.label;
const descriptionOf = (feature: Feature) => FEATURE_CATALOG.find((entry) => entry.key === feature)?.description;

/** What Pro has over Starter, catalog order, as the database sends it. */
const PRO_ONLY = ['opponent_tracking', 'league_wide_stats', 'ai_practice', 'custom_branding', 'league_management'];

interface Change {
  entity_type: 'organization' | 'league' | 'team';
  entity_id: string;
  name: string;
  tier_before: string;
  tier_after: string;
  gained: string[];
  lost: string[];
}

function change(type: Change['entity_type'], id: string, over: Partial<Change> = {}): Change {
  return { entity_type: type, entity_id: id, name: id, tier_before: 'pro', tier_after: 'starter', gained: [], lost: [], ...over };
}

function preview(over: Record<string, unknown> = {}): FakeResult {
  return {
    data: {
      refusal: null,
      changes: [],
      kept: [],
      players_before: 0,
      players_after: 0,
      players_losing: 0,
      players_losing_now: 0,
      players_in_grace: 0,
      grace_until_earliest: null,
      grace_until_latest: null,
      players_billed: 0,
      ...over,
    },
  };
}

type Results = Record<string, FakeResult | FakeResult[] | FakeResultFor>;

interface TeamScenario {
  record?: { tier: string; status?: string; includes_player_pro?: boolean; player_pro_grace_days?: number; updated_at?: string };
  /** `payer` is the organization whose plan the league has; the league pays without one. */
  league?: { name: string; tier: string; payer?: string; playerPro?: boolean; has?: string[] };
  /** The tournament the team was made for, which gives it Starter. */
  tournament?: string;
  /** The features the team has now. */
  has?: string[];
  preview?: FakeResult;
  results?: Results;
  platformAdmin?: boolean;
}

/** `resolve_entity_features` rows for each entity asked about, from the features each has now. */
const resolver =
  (features: Record<string, string[]>): FakeResultFor =>
  (call) => ({
    data: (call.payload as { p_entity_ids: string[] }).p_entity_ids.flatMap((id) =>
      FEATURE_CATALOG.map(({ key }) => ({ entity_id: id, feature: key, enabled: (features[id] ?? []).includes(key) })),
    ),
  });

function teamDb(scenario: TeamScenario) {
  return fakeDb({
    'user_profiles.select': (call: FakeCall) =>
      call.filters.id === ACTOR ? { data: { is_platform_admin: scenario.platformAdmin === true } } : { data: [] },
    'teams.select': { data: { id: TEAM_ID, name: 'Hawks' } },
    'team_members.select': (call: FakeCall) =>
      call.filters.user_id === ACTOR ? { data: scenario.platformAdmin ? null : { role: 'head_coach' } } : { data: [] },
    'subscriptions.select': (call: FakeCall) => {
      const row = { id: RECORD_ID, entity_type: 'team', team_id: TEAM_ID, status: 'active', updated_at: RECORD_UPDATED_AT, ...scenario.record };
      const isRead = call.filters.entity_type === 'team' && (call.filters.status as string[]).includes(row.status);
      // The billing page reads a list for a set of teams; the league plan switch one row for this team.
      if (typeof call.filters.team_id === 'string') return { data: scenario.record && isRead ? row : null };
      return { data: scenario.record && isRead ? [row] : [] };
    },
    // The billing page reads every league, a page at a time; the menu's league is a single row.
    'league_members.select': (call: FakeCall) => {
      if (call.range) return { data: scenario.league ? [{ league_id: LEAGUE_A, leagues: { name: scenario.league.name } }] : [] };
      return { data: scenario.league ? { leagues: { id: LEAGUE_A, name: scenario.league.name } } : null };
    },
    'tournaments.select': { data: scenario.tournament ? { name: scenario.tournament } : null },
    'rpc.entity_plans': (call: FakeCall) => {
      if ((call.payload as { p_entity_type: string }).p_entity_type === 'team') {
        const { record, tournament } = scenario;
        if (!tournament) return { data: [] };
        const plan = record && record.tier !== 'free'
          ? { tier: record.tier, source_entity_type: 'team', source_name: 'Hawks' }
          : { tier: 'starter', source_entity_type: 'tournament', source_name: tournament };
        return { data: [{ entity_id: TEAM_ID, status: 'active', ...plan }] };
      }
      return { data: scenario.league
        ? [
            {
              entity_id: LEAGUE_A,
              tier: scenario.league.tier,
              status: 'active',
              source_entity_type: scenario.league.payer ? 'organization' : 'league',
              source_name: scenario.league.payer ?? scenario.league.name,
            },
          ]
        : [] };
    },
    'rpc.entity_feature_covering_plans': {
      data: scenario.league?.playerPro ? [{ owner_type: 'league', owner_name: scenario.league.name, by_tier: false, by_addon: true }] : [],
    },
    'rpc.resolve_entity_features': resolver({ [TEAM_ID]: scenario.has ?? [], [LEAGUE_A]: scenario.league?.has ?? [] }),
    'player_team_memberships.select': { data: [] },
    'rpc.preview_plan_change': scenario.preview ?? preview(),
    ...scenario.results,
  });
}

interface OrgScenario {
  record?: { tier: string; status?: string; includes_player_pro?: boolean; player_pro_grace_days?: number };
  leagueRecord?: { tier: string; status?: string; includes_player_pro?: boolean; player_pro_grace_days?: number };
  leagues?: string[];
  /** Each in League A unless it names its league. */
  teams?: Array<{ id: string; counted: boolean; league?: string }>;
  /** The features each entity (by id) has now. */
  has?: Record<string, string[]>;
  /** A one-league organization made for its league, which has no home page. */
  automatic?: boolean;
  preview?: FakeResult;
  results?: Results;
}

function orgDb(scenario: OrgScenario) {
  const leagues = scenario.leagues ?? [LEAGUE_A, LEAGUE_B];
  return fakeDb({
    'user_profiles.select': { data: { is_platform_admin: false } },
    'organization_staff.select': { data: { organizations: { id: ORG_ID, name: 'Valley', slug: 'valley' } } },
    'organizations.select': { data: { auto_created: scenario.automatic === true } },
    'leagues.select': { data: leagues.map((id) => ({ id })) },
    'rpc.billable_teams': {
      data: (scenario.teams ?? []).map((team) => ({
        team_id: team.id,
        team_name: team.id,
        league_id: team.league ?? LEAGUE_A,
        league_name: team.league === LEAGUE_B ? 'South' : 'North',
        counted: team.counted,
        reason: team.counted ? null : 'own_plan',
      })),
    },
    'subscriptions.select': (call: FakeCall) => {
      if (call.filters.entity_type === 'organization' && scenario.record) {
        return { data: [{ entity_type: 'organization', organization_id: ORG_ID, status: 'active', ...scenario.record }] };
      }
      if (call.filters.entity_type === 'league' && scenario.leagueRecord) {
        return { data: [{ entity_type: 'league', league_id: LEAGUE_A, status: 'active', ...scenario.leagueRecord }] };
      }
      return { data: [] };
    },
    'league_members.select': {
      data: (scenario.teams ?? []).map((team) => ({ team_id: team.id, league_id: team.league ?? LEAGUE_A })),
    },
    'player_team_memberships.select': { data: [] },
    'rpc.preview_plan_change': scenario.preview ?? preview(),
    ...(scenario.has && { 'rpc.resolve_entity_features': resolver(scenario.has) }),
    ...scenario.results,
  });
}

type Selection = { plan: string; period?: string; players?: boolean };

const teamInput = (to: Selection) => ({ type: 'team', id: TEAM_ID, period: 'monthly', players: false, ...to });
const orgInput = (to: Selection) => ({ type: 'organization', id: ORG_ID, period: 'monthly', players: false, ...to });

async function review(fake: ReturnType<typeof fakeDb>, input: unknown): Promise<PlanChangeReviewData> {
  const result = await loadPlanChangeReview(fake.db, ACTOR, input);
  if (!result.ok) throw new Error(`${result.code}: ${result.error}`);
  return result.data;
}

const featuresOf = (lines: Array<{ feature: Feature }>) => lines.map((line) => line.feature);
const previewCalls = (fake: ReturnType<typeof fakeDb>) => fake.calls.filter((c) => c.table === 'rpc.preview_plan_change');
const reads = (fake: ReturnType<typeof fakeDb>, table: string) => fake.calls.filter((c) => c.table === table);

beforeEach(() => {
  process.env.BILLING_PAGE_ENABLED = 'true';
  jest.mocked(reportError).mockClear();
});
afterAll(() => {
  delete process.env.BILLING_PAGE_ENABLED;
});

describe('loadPlanChangeReview for a team', () => {
  it('should list the losses of its own row in catalog order, without league management for a team in no league', async () => {
    const lost = ['custom_branding', 'league_management', 'opponent_tracking', 'ai_practice'];
    const data = await review(
      teamDb({ record: { tier: 'pro' }, preview: preview({ changes: [change('team', TEAM_ID, { lost })] }) }),
      teamInput({ plan: 'starter' }),
    );
    expect(featuresOf(data.losses)).toEqual([Feature.OPPONENT_TRACKING, Feature.AI_PRACTICE, Feature.CUSTOM_BRANDING]);
    expect(data.losses[0]).toEqual({
      feature: Feature.OPPONENT_TRACKING,
      label: 'Opponent tracking',
      text: 'Opponent stats and AI scouting cards are hidden for your team.',
      data: 'Kept.',
    });
    expect(data.gains).toEqual([]);
    expect(data).toMatchObject({ kind: 'downgrade', takesEffect: 'by_us', readOnly: false, unavailable: null });
    expect(data.from).toEqual({ tier: 'pro', period: 'monthly', playerProfiles: false });
    expect(data.to).toEqual({ tier: 'starter', period: 'monthly', playerProfiles: false });
    expect(data.owner).toEqual({ type: 'team', id: TEAM_ID, name: 'Hawks', slug: null });
    expect(data.affected).toEqual({ names: [], total: 0, unaffected: 0 });
  });

  describe("the links to the team's league", () => {
    const starterLeague = { name: 'Valley', tier: 'starter' };
    const changing = (key: 'gained' | 'lost') => preview({ changes: [change('team', TEAM_ID, { [key]: ['league_management'] })] });

    it('should be lost on the web and the phone when the league does not have them itself', async () => {
      const fake = teamDb({ record: { tier: 'pro' }, league: starterLeague, has: ['league_management'], preview: changing('lost') });
      const data = await review(fake, teamInput({ plan: 'free' }));
      expect(data.losses).toEqual([
        {
          feature: Feature.LEAGUE_MANAGEMENT,
          label: 'League management',
          text: 'The links to your league leave the web menu, and League leaves the More tab in the phone app.',
          data: 'Kept.',
        },
      ]);
      expect(data.keeps).toEqual(CORE_LABELS);
      expect(reads(fake, 'league_members').find((c) => !c.range)?.filters).toEqual({ team_id: TEAM_ID, is_active: true });
    });

    it('should be gained on the web and the phone', async () => {
      const data = await review(teamDb({ league: starterLeague, preview: changing('gained') }), teamInput({ plan: 'pro' }));
      expect(data.gains.map((line) => line.text)).toEqual([
        'The links to your league show in the web menu, and League shows in the More tab in the phone app.',
      ]);
    });

    it("should change only on the phone when the league's own features keep the web links", async () => {
      const league = { name: 'Valley', tier: 'pro', has: ['league_management'] };
      const data = await review(teamDb({ record: { tier: 'free' }, league, preview: changing('gained') }), teamInput({ plan: 'free' }));
      expect(data.kind).toBe('use_league_plan');
      expect(data.gains.map((line) => line.text)).toEqual([
        'League shows in the More tab in the phone app. The links to your league are already in the web menu.',
      ]);
      const lost = await review(teamDb({ record: { tier: 'pro' }, league, preview: changing('lost') }), teamInput({ plan: 'free' }));
      expect(lost.losses.map((line) => line.text)).toEqual([
        'League leaves the More tab in the phone app. The links to your league stay in the web menu.',
      ]);
    });

    it('should be kept only by a team in a league', async () => {
      const kept = async (league?: TeamScenario['league']) =>
        (await review(teamDb({ record: { tier: 'pro' }, league, has: ['league_management'] }), teamInput({ plan: 'free' }))).keeps;
      expect(await kept(starterLeague)).toEqual([...CORE_LABELS, 'League management']);
      expect(await kept()).toEqual(CORE_LABELS);
    });

    it('should answer failed, not a guess, when the league cannot be read', async () => {
      const fake = teamDb({
        record: { tier: 'pro' },
        preview: changing('lost'),
        results: { 'league_members.select': (call) => (call.range ? { data: [] } : { error: { message: 'x' } }) },
      });
      expect(await loadPlanChangeReview(fake.db, ACTOR, teamInput({ plan: 'free' }))).toMatchObject({ ok: false, code: 'failed' });
    });
  });

  describe("its sponsors when its own custom branding changes", () => {
    const BRANDING = ['custom_branding', 'league_management'];
    const valley = (has: string[]) => ({ name: 'Valley', tier: has.length > 0 ? 'starter' : 'free', has });
    const brandingText = async (key: 'gained' | 'lost', league?: TeamScenario['league'], results?: Results) => {
      const changes = [change('team', TEAM_ID, { [key]: BRANDING })];
      const data = await review(
        teamDb({ record: { tier: key === 'lost' ? 'all_star' : 'starter' }, league, preview: preview({ changes }), results }),
        teamInput({ plan: key === 'lost' ? 'pro' : 'all_star' }),
      );
      const lines = key === 'lost' ? data.losses : data.gains;
      return lines.find((line) => line.feature === Feature.CUSTOM_BRANDING)?.text;
    };

    it('should not change while its league has league management', async () => {
      expect(await brandingText('lost', valley(['league_management']))).toBe("Your team's logo and colors stay, but they can't be changed.");
      expect(await brandingText('gained', valley(['league_management']))).toBe("Add or change your team's logo and colors.");
    });

    it('should change with it when its league has none', async () => {
      expect(await brandingText('lost', valley([]))).toMatch(/ Sponsors stop showing on your team's page\.$/);
      expect(await brandingText('gained', valley([]))).toMatch(/ Sponsors can show on your team's page\.$/);
    });

    it('should have none to lose in no league, and need one to show any', async () => {
      expect(await brandingText('lost')).not.toMatch(/sponsor/i);
      expect(await brandingText('gained')).toMatch(/ once it's in a league\.$/);
    });

    it('should count every league the team is in, not only the one its links go to', async () => {
      const inBoth: Results = {
        'league_members.select': (call) =>
          call.range
            ? { data: [LEAGUE_A, LEAGUE_B].map((league_id) => ({ league_id, leagues: { name: league_id } })) }
            : { data: { leagues: { id: LEAGUE_A, name: 'Valley' } } },
        'rpc.resolve_entity_features': resolver({ [LEAGUE_B]: ['league_management'] }),
      };
      expect(await brandingText('lost', valley([]), inBoth)).not.toMatch(/sponsor/i);
    });

    it("should answer failed, not a guess, when the league's features cannot be read", async () => {
      const changes = [change('team', TEAM_ID, { lost: ['custom_branding'] })];
      const results: Results = {
        'rpc.resolve_entity_features': (call) =>
          (call.payload as { p_entity_type: string }).p_entity_type === 'league' ? { data: [] } : resolver({})(call),
      };
      const fake = teamDb({ record: { tier: 'all_star' }, league: valley([]), preview: preview({ changes }), results });
      expect(await loadPlanChangeReview(fake.db, ACTOR, teamInput({ plan: 'pro' }))).toMatchObject({ ok: false, code: 'failed' });
    });
  });

  describe('a plan set by hand', () => {
    it.each<[string, TeamScenario, Selection]>([
      ['a higher plan', { record: { tier: 'starter' } }, { plan: 'pro' }],
      ['a lower plan', { record: { tier: 'pro' } }, { plan: 'starter' }],
      ['a year', { record: { tier: 'pro' } }, { plan: 'pro', period: 'yearly' }],
      ['player profiles', { record: { tier: 'all_star' } }, { plan: 'all_star', players: true }],
      ['Free', { record: { tier: 'pro' } }, { plan: 'free' }],
      ["its league's plan", { record: { tier: 'pro' }, league: { name: 'Valley', tier: 'starter' } }, { plan: 'free' }],
    ])('should quote no bill and no paid period on the way to %s', async (_name, scenario, to) => {
      const data = await review(teamDb(scenario), teamInput(to));
      expect(data).toMatchObject({ isManaged: true, bill: null, takesEffect: 'by_us', unavailable: null });
    });

    it('should hold for an organization too', async () => {
      const data = await review(orgDb({ record: { tier: 'pro' } }), orgInput({ plan: 'starter' }));
      expect(data).toMatchObject({ isManaged: true, bill: null, takesEffect: 'by_us' });
    });

    it.each<[string, TeamScenario]>([
      ['a free team', {}],
      ['a trial', { record: { tier: 'starter', status: 'trial' } }],
      ['a team held back by a Free record', { record: { tier: 'free' }, league: { name: 'Valley', tier: 'starter' } }],
    ])('should not be said of %s', async (_name, scenario) => {
      const data = await review(teamDb(scenario), teamInput({ plan: 'pro' }));
      expect(data).toMatchObject({ isManaged: false, kind: 'subscribe', takesEffect: 'on_payment', bill: { totalCents: 599 } });
    });
  });

  it('should review a past due plan as Free: buying it again is a first purchase at the list price', async () => {
    const record = { tier: 'pro', status: 'past_due' };
    const data = await review(
      teamDb({ record, preview: preview({ changes: [change('team', TEAM_ID, { tier_before: 'free', tier_after: 'pro', gained: ['spray_charts'] })] }) }),
      teamInput({ plan: 'pro' }),
    );
    expect(data).toMatchObject({ kind: 'subscribe', takesEffect: 'on_payment', isManaged: false, from: { tier: 'free' }, bill: { totalCents: 599 } });
    expect(featuresOf(data.gains)).toEqual([Feature.SPRAY_CHARTS]);
    expect(await loadPlanChangeReview(teamDb({ record }).db, ACTOR, teamInput({ plan: 'free' }))).toMatchObject({ ok: false, code: 'conflict' });
  });

  it('should refuse the plan it already has when another plan gives the player profiles too', async () => {
    const own = { tier: 'all_star', includes_player_pro: true, player_pro_grace_days: 30 };
    const typed = teamInput({ plan: 'all_star', players: true });
    const managed = teamDb({ record: own, league: { name: 'Valley', tier: 'free', playerPro: true } });
    expect(await loadPlanChangeReview(managed.db, ACTOR, typed)).toMatchObject({ ok: false, code: 'conflict' });
    const covered = teamDb({ league: { name: 'Valley', tier: 'all_star', playerPro: true } });
    expect(await loadPlanChangeReview(covered.db, ACTOR, typed)).toMatchObject({ ok: false, code: 'conflict' });
    for (const fake of [managed, covered]) expect(previewCalls(fake)).toEqual([]);
    // Dropping its own is still a change, and a trial can still buy its own plan.
    expect((await review(managed, teamInput({ plan: 'all_star' }))).kind).toBe('downgrade');
    const trial = teamDb({ record: { ...own, status: 'trial' }, league: { name: 'Valley', tier: 'free', playerPro: true } });
    expect((await review(trial, typed)).kind).toBe('subscribe');
  });

  it('should put the counts of what is lost in the text, scoped to the team', async () => {
    const lost = ['unlimited_staff', 'player_documents', 'announcement_channels', 'topic_channels'];
    const fake = teamDb({
      record: { tier: 'starter' },
      preview: preview({ changes: [change('team', TEAM_ID, { tier_after: 'free', lost })] }),
      results: {
        'team_members.select': (call) =>
          call.filters.user_id === ACTOR
            ? { data: { role: 'head_coach' } }
            : {
                data: [
                  { team_id: TEAM_ID, user_id: 'c1', role: 'head_coach' },
                  { team_id: TEAM_ID, user_id: 'c2', role: 'assistant_coach' },
                  { team_id: TEAM_ID, user_id: 'c3', role: 'scorekeeper' },
                  { team_id: TEAM_ID, user_id: 'p1', role: 'player' },
                  { team_id: TEAM_ID, user_id: 'p2', role: 'parent' },
                ],
              },
        'team_invitations.select': {
          data: [
            { team_id: TEAM_ID, email: 'New@x.test', role: 'assistant_coach' },
            // Already counted: this is c2's address.
            { team_id: TEAM_ID, email: 'C2@x.test', role: 'assistant_coach' },
            { team_id: TEAM_ID, email: 'mom@x.test', role: 'parent' },
          ],
        },
        'user_profiles.select': (call) =>
          call.filters.id === ACTOR ? { data: { is_platform_admin: false } } : { data: [{ id: 'c2', email: 'c2@X.test' }] },
        'player_documents.select': { count: 7 },
        'messages.select': { count: 12 },
        'channels.select': { count: 2 },
      },
    });
    const data = await review(fake, teamInput({ plan: 'free' }));
    const line = (feature: Feature) => data.losses.find((l) => l.feature === feature);
    expect(line(Feature.UNLIMITED_STAFF)?.text).toMatch(/^You have 4 coaching staff, pending invitations included\./);
    expect(line(Feature.PLAYER_DOCUMENTS)?.data).toBe('Kept. 7 documents stay saved.');
    expect(line(Feature.ANNOUNCEMENT_CHANNELS)?.data).toBe('The history is kept, including 12 messages.');
    expect(line(Feature.TOPIC_CHANNELS)?.data).toBe('Kept. 2 channels stay saved.');

    const staffRead = reads(fake, 'team_members').find((c) => c.filters.user_id === undefined);
    expect(staffRead?.filters).toEqual({ team_id: [TEAM_ID], is_active: true });
    expect(reads(fake, 'team_invitations')[0].filters).toEqual({ team_id: [TEAM_ID], status: 'pending' });
    const emailRead = reads(fake, 'user_profiles').find((c) => Array.isArray(c.filters.id));
    expect(emailRead?.filters).toEqual({ id: ['c1', 'c2', 'c3'] });
    // A paged read needs a unique order, or rows repeat and go missing between pages.
    for (const read of [staffRead, reads(fake, 'team_invitations')[0], emailRead]) {
      expect(read?.range).toEqual([0, 999]);
      expect(read?.orders).toEqual(['id']);
    }
    expect(reads(fake, 'player_documents')[0].filters).toEqual({ team_id: [TEAM_ID] });
    expect(reads(fake, 'messages')[0].filters).toEqual({
      'channels.team_id': [TEAM_ID],
      'channels.channel_type': 'announcement',
      'deleted_at is': null,
    });
    expect(reads(fake, 'channels')[0].filters).toEqual({ team_id: [TEAM_ID], channel_type: 'topic' });
    expect(reportError).not.toHaveBeenCalled();
  });

  it('should read only the facts of lost features', async () => {
    const fake = teamDb({ record: { tier: 'pro' }, preview: preview({ changes: [change('team', TEAM_ID, { lost: PRO_ONLY })] }) });
    await review(fake, teamInput({ plan: 'starter' }));
    for (const table of ['team_invitations', 'player_documents', 'messages', 'channels']) expect(reads(fake, table)).toEqual([]);
    expect(reads(fake, 'team_members')).toHaveLength(1);
  });

  it('should drop a number it could not count, report it and keep the review', async () => {
    const fake = teamDb({
      record: { tier: 'starter' },
      preview: preview({ changes: [change('team', TEAM_ID, { lost: ['unlimited_staff', 'player_documents', 'topic_channels'] })] }),
      results: {
        'team_invitations.select': { error: { message: 'x' } },
        'player_documents.select': { error: { message: 'x' } },
        // Answered without an error, but with no count.
        'channels.select': {},
      },
    });
    const data = await review(fake, teamInput({ plan: 'free' }));
    expect(data.losses.map((l) => [l.text, l.data])).toEqual([
      ['You can have up to 3 coaching staff.', "Nobody is removed. Players and parents aren't limited."],
      ["Player documents, injury flags and availability can't be opened or added for your team.", 'Kept.'],
      ["Topic channels leave everyone's list and no new ones can be made.", 'Kept.'],
    ]);
    expect(jest.mocked(reportError).mock.calls.map((c) => c[0])).toEqual(['billing.review', 'billing.review', 'billing.review']);
  });

  it('should list what an override keeps after the core features, and never a feature it lists as lost', async () => {
    const data = await review(
      teamDb({
        record: { tier: 'pro' },
        preview: preview({
          changes: [change('team', TEAM_ID, { lost: ['ai_practice'] })],
          kept: ['custom_branding', 'ai_practice', 'league_management'],
        }),
      }),
      teamInput({ plan: 'starter' }),
    );
    expect(data.keeps).toEqual([...CORE_LABELS, labelOf(Feature.CUSTOM_BRANDING)]);
  });

  it('should list gains with the catalog description, or the truer line where there is one', async () => {
    const data = await review(
      teamDb({ preview: preview({ changes: [change('team', TEAM_ID, { gained: ['topic_channels', 'spray_charts', 'league_management'] })] }) }),
      teamInput({ plan: 'starter' }),
    );
    expect(data.gains).toEqual([
      { feature: Feature.SPRAY_CHARTS, label: 'Spray charts', text: descriptionOf(Feature.SPRAY_CHARTS), data: null },
      { feature: Feature.TOPIC_CHANNELS, label: 'Topic channels', text: 'Create channels for separate topics.', data: null },
    ]);
    expect(data).toMatchObject({ kind: 'subscribe', takesEffect: 'on_payment', losses: [] });
    expect(data.bill).toEqual({ lines: [{ kind: 'teams', label: 'Teams', quantity: 1, unitCents: 399, totalCents: 399 }], totalCents: 399 });
  });

  it('should send the player add-on only with All-Star', async () => {
    for (const plan of ['starter', 'pro']) {
      const lower = teamDb({});
      const onLower = await review(lower, teamInput({ plan, players: true }));
      expect(previewCalls(lower)[0].payload).toEqual({
        p_entity_type: 'team',
        p_entity_id: TEAM_ID,
        p_tier: plan,
        p_player_pro: false,
      });
      expect(onLower.to.playerProfiles).toBe(false);
      expect(onLower.bill?.lines.map((line) => line.label)).toEqual(['Teams']);
    }

    // The quote counts the players the plan would cover, as the preview works them out.
    const allStar = teamDb({ preview: preview({ players_billed: 1 }) });
    const onAllStar = await review(allStar, teamInput({ plan: 'all_star', period: 'yearly', players: true }));
    expect(previewCalls(allStar)[0].payload).toMatchObject({ p_tier: 'all_star', p_player_pro: true });
    expect(onAllStar.bill).toEqual({
      lines: [
        { kind: 'teams', label: 'Teams', quantity: 1, unitCents: 9588, totalCents: 9588 },
        { kind: 'players', label: 'Player profiles', quantity: 1, unitCents: 2388, totalCents: 2388 },
      ],
      totalCents: 11976,
    });
  });

  it('should say Player Pro is gained when the change gives it to players', async () => {
    const data = await review(
      teamDb({ record: { tier: 'all_star' }, preview: preview({ changes: [change('team', TEAM_ID, { tier_after: 'all_star', gained: ['player_pro'] })] }) }),
      teamInput({ plan: 'all_star', players: true }),
    );
    expect(data.gains).toEqual([
      { feature: Feature.PLAYER_PRO, label: 'Player Pro', text: descriptionOf(Feature.PLAYER_PRO), data: null },
    ]);
    expect(data.kind).toBe('upgrade');
  });

  it('should count the players losing Player Pro with the grace of the record, not as a loss line', async () => {
    const data = await review(
      teamDb({
        record: { tier: 'all_star', includes_player_pro: true, player_pro_grace_days: 45 },
        preview: preview({ changes: [change('team', TEAM_ID, { tier_after: 'all_star', lost: ['player_pro'] })], players_before: 9, players_losing: 8 }),
      }),
      teamInput({ plan: 'all_star' }),
    );
    expect(data.playersLosing).toEqual({ timing: 'later', count: 8, graceDays: 45 });
    expect(data.losses).toEqual([]);
    expect(data.kind).toBe('downgrade');
  });

  it('should have no players losing when none do, and not list Player Pro as kept when some do', async () => {
    const none = await review(
      teamDb({ record: { tier: 'pro' }, preview: preview({ changes: [change('team', TEAM_ID, { lost: ['player_pro'] })], players_before: 2 }) }),
      teamInput({ plan: 'starter' }),
    );
    expect(none.playersLosing).toBeNull();
    const some = await review(
      teamDb({ record: { tier: 'pro', includes_player_pro: true, player_pro_grace_days: 30 }, preview: preview({ kept: ['player_pro'], players_losing: 1 }) }),
      teamInput({ plan: 'starter' }),
    );
    expect(some.keeps).toEqual(CORE_LABELS);
  });

  it('should answer failed when players lose Player Pro and no record gives a grace period', async () => {
    const fake = teamDb({ record: { tier: 'pro', includes_player_pro: true }, preview: preview({ players_losing: 3 }) });
    expect(await loadPlanChangeReview(fake.db, ACTOR, teamInput({ plan: 'starter' }))).toMatchObject({ ok: false, code: 'failed' });
  });

  it('should show both lists when giving up its own record both adds and removes features', async () => {
    const data = await review(
      teamDb({
        record: { tier: 'free' },
        league: { name: 'Valley Pro', tier: 'pro' },
        preview: preview({ changes: [change('team', TEAM_ID, { tier_before: 'free', tier_after: 'pro', gained: ['ai_practice'], lost: ['spray_charts'] })] }),
      }),
      teamInput({ plan: 'free' }),
    );
    expect(featuresOf(data.gains)).toEqual([Feature.AI_PRACTICE]);
    expect(featuresOf(data.losses)).toEqual([Feature.SPRAY_CHARTS]);
    expect(data.kind).toBe('use_league_plan');
  });

  it('should review using the league plan when its own Free record holds it back', async () => {
    const fake = teamDb({
      record: { tier: 'free' },
      league: { name: 'Valley Pro', tier: 'pro' },
      preview: preview({ changes: [change('team', TEAM_ID, { tier_before: 'free', tier_after: 'pro', gained: PRO_ONLY })] }),
    });
    const data = await review(fake, teamInput({ plan: 'free' }));
    expect(data).toMatchObject({ kind: 'use_league_plan', takesEffect: 'now', unavailable: null, losses: [], leaguePlan: 'Valley Pro' });
    expect(featuresOf(data.gains)).toEqual([
      Feature.OPPONENT_TRACKING,
      Feature.LEAGUE_WIDE_STATS,
      Feature.AI_PRACTICE,
      Feature.CUSTOM_BRANDING,
      Feature.LEAGUE_MANAGEMENT,
    ]);
    expect(data.bill).toEqual({ lines: [], totalCents: 0 });
    expect(previewCalls(fake)[0].payload).toEqual({ p_entity_type: 'team', p_entity_id: TEAM_ID, p_tier: 'free', p_player_pro: false });
  });

  describe('switching to the league plan', () => {
    const heldBack = (over: Partial<TeamScenario> = {}) =>
      teamDb({
        record: { tier: 'free' },
        league: { name: 'Valley Pro', tier: 'pro' },
        preview: preview({ changes: [change('team', TEAM_ID, { tier_before: 'free', tier_after: 'pro', gained: PRO_ONLY })] }),
        ...over,
      });
    const codeOf = async (over: Partial<TeamScenario> = {}) => (await review(heldBack(over), teamInput({ plan: 'free' }))).confirmation;

    it('should give a code for what is shown, the same each time it is worked out', async () => {
      const code = await codeOf();
      expect(code).toMatch(/^[0-9a-f]{64}$/);
      expect(await codeOf()).toBe(code);
    });

    it.each<[string, Partial<TeamScenario>]>([
      ['the record was edited', { record: { tier: 'free', updated_at: '2026-12-01T10:05:00+00:00' } }],
      [
        'a feature would be lost',
        { preview: preview({ changes: [change('team', TEAM_ID, { tier_before: 'free', tier_after: 'pro', gained: PRO_ONLY, lost: ['player_pro'] })] }) },
      ],
      [
        'a player would lose Player Pro',
        {
          record: { tier: 'free', includes_player_pro: true },
          preview: preview({
            changes: [change('team', TEAM_ID, { tier_before: 'free', tier_after: 'pro', gained: PRO_ONLY })],
            players_losing: 1,
            players_losing_now: 1,
          }),
        },
      ],
    ])('should give another code when %s', async (_name, over) => {
      expect(await codeOf(over)).not.toBe(await codeOf());
    });

    it('should give another code when only who loses Player Pro changes', async () => {
      const until = '2027-01-20T15:00:00+00:00';
      const losing = (over: Record<string, unknown>) => ({
        record: { tier: 'free', includes_player_pro: true },
        preview: preview({ grace_until_earliest: until, grace_until_latest: until, ...over }),
      });
      const oneInGrace = await codeOf(losing({ players_losing: 1, players_in_grace: 1 }));
      const twoOneRightAway = await codeOf(losing({ players_losing: 2, players_in_grace: 1, players_losing_now: 1 }));
      expect(twoOneRightAway).not.toBe(oneInGrace);
    });

    it('should keep the code when only the grace end dates move on', async () => {
      const losing = (until: string) => ({
        record: { tier: 'free', includes_player_pro: true },
        preview: preview({ players_losing: 1, players_in_grace: 1, grace_until_earliest: until, grace_until_latest: until }),
      });
      expect(await codeOf(losing('2027-01-20T15:00:00+00:00'))).toBe(await codeOf(losing('2027-01-20T16:00:00+00:00')));
    });

    it('should tell who loses Player Pro right away and until when the others keep it, as it happens now', async () => {
      const data = await review(
        heldBack({
          record: { tier: 'free', includes_player_pro: true },
          preview: preview({
            players_losing: 3,
            players_losing_now: 1,
            players_in_grace: 2,
            grace_until_earliest: '2027-01-20T15:00:00+00:00',
            grace_until_latest: '2027-02-02T15:00:00+00:00',
          }),
        }),
        teamInput({ plan: 'free' }),
      );
      expect(data.playersLosing).toEqual({
        timing: 'now',
        count: 3,
        rightAway: 1,
        graceUntil: { earliest: '2027-01-20T15:00:00+00:00', latest: '2027-02-02T15:00:00+00:00' },
      });
    });

    it('should give no code to any other change', async () => {
      const data = await review(teamDb({ record: { tier: 'pro' } }), teamInput({ plan: 'starter' }));
      expect(data.confirmation).toBeNull();
    });
  });

  it('should quote player profiles for the players the plan would cover, not every login on the roster', async () => {
    // One login on the roster, but an override keeps Player Pro off, so the plan would cover nobody.
    const fake = teamDb({
      results: { 'player_team_memberships.select': { data: [{ players: { user_id: 'u1', is_active: true, is_guest_only: false } }] } },
      preview: preview({ players_billed: 0 }),
    });
    const data = await review(fake, teamInput({ plan: 'all_star', players: true }));
    expect(data.bill).toEqual({
      lines: [
        { kind: 'teams', label: 'Teams', quantity: 1, unitCents: 799, totalCents: 799 },
        { kind: 'players', label: 'Player profiles', quantity: 0, unitCents: 199, totalCents: 0 },
      ],
      totalCents: 799,
    });
  });

  it.each([
    ['a covered team asking for less', undefined, { plan: 'starter' }, 'Valley Pro already gives you Pro. Starter would give you less.'],
    ['a covered team asking for Free', undefined, { plan: 'free' }, 'Valley Pro already gives you Pro. Free would give you less.'],
    ['a covered team asking to pay yearly for the same plan', undefined, { plan: 'pro', period: 'yearly' }, 'Valley Pro already gives you Pro.'],
    ['a held back team asking for less than the league', { tier: 'free' }, { plan: 'starter' }, 'Valley Pro already gives you Pro. Starter would give you less.'],
    ['a held back team asking to buy what the league gives', { tier: 'starter' }, { plan: 'pro' }, 'Valley Pro already gives you Pro.'],
    [
      'a team held back by its own paid plan asking for Free',
      { tier: 'starter' },
      { plan: 'free' },
      "Your team's Starter plan is managed by InningLink. Contact us to switch to Valley Pro's plan.",
    ],
    [
      'a team held back by its own trial asking for Free',
      { tier: 'starter', status: 'trial' },
      { plan: 'free' },
      "Your team's Starter plan is managed by InningLink. Contact us to switch to Valley Pro's plan.",
    ],
  ])('should not offer %s', async (_name, record, to, sentence) => {
    const fake = teamDb({ record, league: { name: 'Valley Pro', tier: 'pro' } });
    const data = await review(fake, teamInput(to));
    expect(data.unavailable).toBe(sentence);
    expect(data).toMatchObject({ gains: [], losses: [], keeps: [], playersLosing: null, bill: null, leaguePlan: 'Valley Pro' });
    expect(data.kind).not.toBe('use_league_plan');
    expect(data.affected).toEqual({ names: [], total: 0, unaffected: 0 });
    expect(previewCalls(fake)).toEqual([]);
  });

  describe('a team made for a tournament', () => {
    const tournament = 'July Cup';

    it.each<[string, TeamScenario, Selection, string]>([
      ['Free', { tournament }, { plan: 'free' }, 'July Cup already gives you Starter. Free would give you less.'],
      ['Free, over its own Free record', { tournament, record: { tier: 'free' } }, { plan: 'free' }, 'July Cup already gives you Starter. Free would give you less.'],
      ['Starter by the year', { tournament }, { plan: 'starter', period: 'yearly' }, 'July Cup already gives you Starter.'],
      ['Starter in place of its own Pro', { tournament, record: { tier: 'pro' } }, { plan: 'starter' }, 'July Cup already gives you Starter.'],
    ])('should not be sold %s', async (_name, scenario, to, sentence) => {
      const fake = teamDb(scenario);
      expect((await review(fake, teamInput(to))).unavailable).toBe(sentence);
      expect(previewCalls(fake)).toEqual([]);
    });

    it('should buy a higher plan as a first purchase', async () => {
      const data = await review(teamDb({ tournament, record: { tier: 'free' } }), teamInput({ plan: 'pro' }));
      expect(data).toMatchObject({ kind: 'subscribe', takesEffect: 'on_payment', unavailable: null, from: { tier: 'starter' }, bill: { totalCents: 599 } });
    });

    it("should switch from Starter to its league's plan when its own Free record holds it back", async () => {
      const fake = teamDb({
        tournament,
        record: { tier: 'free' },
        league: { name: 'Valley Pro', tier: 'pro' },
        results: { 'rpc.use_league_plan': { data: null } },
      });
      const data = await review(fake, teamInput({ plan: 'free' }));
      expect(data).toMatchObject({ kind: 'use_league_plan', takesEffect: 'now', unavailable: null, from: { tier: 'starter' } });
      expect(await applyLeaguePlan(fake.db, ACTOR, { teamId: TEAM_ID, confirmation: data.confirmation })).toEqual({ ok: true, data: null });
      expect(reads(fake, 'rpc.use_league_plan').map((c) => c.payload)).toEqual([
        { p_team_id: TEAM_ID, p_subscription_id: RECORD_ID, p_expected_updated_at: RECORD_UPDATED_AT },
      ]);
    });

    it('should go to Starter when its own plan ends', async () => {
      const data = await review(teamDb({ tournament, record: { tier: 'pro' } }), teamInput({ plan: 'free' }));
      expect(data).toMatchObject({ kind: 'cancel', unavailable: null, fallback: { by: 'July Cup', tier: 'starter', fromTournament: true } });
    });
  });

  it('should call a covered team buying a higher plan a subscribe, since it has paid nothing', async () => {
    const fake = teamDb({ league: { name: 'Valley Starter', tier: 'starter' } });
    const data = await review(fake, teamInput({ plan: 'pro' }));
    expect(data).toMatchObject({ kind: 'subscribe', takesEffect: 'on_payment', unavailable: null, from: { tier: 'starter' } });
    expect(previewCalls(fake)).toHaveLength(1);
  });

  it('should refuse the selection it already has', async () => {
    const managed = teamDb({ record: { tier: 'pro' } });
    expect(await loadPlanChangeReview(managed.db, ACTOR, teamInput({ plan: 'pro' }))).toMatchObject({ ok: false, code: 'conflict' });
    const free = teamDb({});
    expect(await loadPlanChangeReview(free.db, ACTOR, teamInput({ plan: 'free' }))).toMatchObject({ ok: false, code: 'conflict' });
    const covered = teamDb({ league: { name: 'Valley Pro', tier: 'pro' } });
    expect(await loadPlanChangeReview(covered.db, ACTOR, teamInput({ plan: 'pro' }))).toMatchObject({ ok: false, code: 'conflict' });
    for (const fake of [managed, free, covered]) expect(previewCalls(fake)).toEqual([]);
  });

  it('should name no league plan for a team on its own plan', async () => {
    const data = await review(teamDb({ record: { tier: 'pro' }, league: { name: 'Valley Pro', tier: 'pro' } }), teamInput({ plan: 'starter' }));
    expect(data.leaguePlan).toBeNull();
  });

  it.each(['active', 'trial'])("should say which plan the team goes to when its own %s plan ends", async (status) => {
    const league = { name: 'Valley', tier: 'starter', payer: 'Riverside' };
    const data = await review(teamDb({ record: { tier: 'pro', status }, league }), teamInput({ plan: 'free' }));
    expect(data).toMatchObject({
      kind: 'cancel',
      onTrial: status === 'trial',
      fallback: { by: 'Riverside', via: 'Valley', tier: 'starter' },
      leaguePlan: null,
      unavailable: null,
    });
    const alone = await review(teamDb({ record: { tier: 'pro', status } }), teamInput({ plan: 'free' }));
    expect(alone.fallback).toBeNull();
    // Only ending the plan leads there; any other change is to a plan of its own.
    expect((await review(teamDb({ record: { tier: 'pro', status }, league }), teamInput({ plan: 'starter' }))).fallback).toBeNull();
  });

  it('should name the organization that pays, and the league the team knows', async () => {
    const league = { name: 'Valley', tier: 'pro', payer: 'Riverside' };
    const covered = await review(teamDb({ league }), teamInput({ plan: 'starter' }));
    expect(covered).toMatchObject({ leaguePlan: 'Riverside', onTrial: false, fallback: null });
    expect(covered.unavailable).toBe("Riverside (Valley's organization) already gives you Pro. Starter would give you less.");
    const heldBack = await review(teamDb({ record: { tier: 'free' }, league }), teamInput({ plan: 'free' }));
    expect(heldBack).toMatchObject({ kind: 'use_league_plan', leaguePlan: 'Riverside' });
  });

  it("should never sell a covered team the player profiles its league's plan includes", async () => {
    const fake = teamDb({ league: { name: 'Valley', tier: 'starter', playerPro: true }, has: ['player_pro'] });
    const data = await review(fake, teamInput({ plan: 'all_star', players: true }));
    expect(data.to.playerProfiles).toBe(false);
    expect(previewCalls(fake)[0].payload).toMatchObject({ p_tier: 'all_star', p_player_pro: false });
    expect(data.bill).toEqual({ lines: [{ kind: 'teams', label: 'Teams', quantity: 1, unitCents: 799, totalCents: 799 }], totalCents: 799 });
    expect(data).toMatchObject({ losses: [], playersLosing: null, playerProfilesEnd: false });
    expect(data.keeps).toContain('Player Pro');
  });

  it.each<[string, TeamScenario, Selection]>([
    ['a trial, its own tier', { record: { tier: 'all_star', status: 'trial' }, league: { name: 'Valley', tier: 'all_star' } }, { plan: 'all_star' }],
    ['a trial, without its add-on', { record: { tier: 'all_star', status: 'trial', includes_player_pro: true }, league: { name: 'Valley', tier: 'all_star' } }, { plan: 'all_star' }],
    ['a managed plan by the year', { record: { tier: 'all_star' }, league: { name: 'Valley', tier: 'all_star' } }, { plan: 'all_star', period: 'yearly' }],
    ['a managed plan with player profiles', { record: { tier: 'all_star' }, league: { name: 'Valley', tier: 'all_star' } }, { plan: 'all_star', players: true }],
  ])('should not sell what its league already gives: %s', async (_name, scenario, to) => {
    const fake = teamDb(scenario);
    const data = await review(fake, teamInput(to));
    expect(data).toMatchObject({ unavailable: 'Valley already gives you All-Star.', bill: null, gains: [], losses: [] });
    expect(previewCalls(fake)).toEqual([]);
  });

  it.each(['active', 'trial'])('should offer an %s plan only what is above the league plan, and ending it', async (status) => {
    const scenario = { record: { tier: 'pro', status }, league: { name: 'Valley', tier: 'pro', payer: 'Riverside' } };
    expect((await review(teamDb(scenario), teamInput({ plan: 'starter' }))).unavailable).toBe(
      "Riverside (Valley's organization) already gives you Pro. Starter would give you less.",
    );
    expect((await review(teamDb(scenario), teamInput({ plan: 'free' }))).unavailable).toBeNull();
    const above = { record: { tier: 'starter', status }, league: { name: 'Valley', tier: 'starter' } };
    expect((await review(teamDb(above), teamInput({ plan: 'pro' }))).unavailable).toBeNull();
  });

  it('should still let a hand-set plan drop its own player profiles in a league with the same plan', async () => {
    const record = { tier: 'all_star', includes_player_pro: true, player_pro_grace_days: 30 };
    const data = await review(teamDb({ record, league: { name: 'Valley', tier: 'all_star' } }), teamInput({ plan: 'all_star' }));
    expect(data).toMatchObject({ kind: 'downgrade', unavailable: null });
  });

  // A plan set by hand has no bill to quote.
  it.each([
    [undefined, 799],
    [{ tier: 'free' }, 799],
    [{ tier: 'starter' }, undefined],
    [{ tier: 'starter', status: 'trial' }, 799],
  ])(
    'should not bill a team (own plan %j) for player profiles another plan gives it',
    async (record, totalCents) => {
      const fake = teamDb({ record, league: { name: 'Valley', tier: 'free', playerPro: true } });
      const data = await review(fake, teamInput({ plan: 'all_star', players: true }));
      expect(data.to.playerProfiles).toBe(false);
      expect(data.playerProfilesFrom).toBe('Valley');
      expect(data.bill?.totalCents).toBe(totalCents);
      expect(previewCalls(fake)[0].payload).toMatchObject({ p_player_pro: false });
    },
  );

  it('should say player profiles end only when the team really loses Player Pro', async () => {
    const record = { tier: 'all_star', includes_player_pro: true, player_pro_grace_days: 30 };
    const ends = preview({ changes: [change('team', TEAM_ID, { lost: ['player_pro'] })] });
    expect((await review(teamDb({ record, preview: ends }), teamInput({ plan: 'all_star' }))).playerProfilesEnd).toBe(true);
    expect((await review(teamDb({ record, has: ['player_pro'] }), teamInput({ plan: 'all_star' }))).playerProfilesEnd).toBe(false);
  });

  describe('what a team keeps', () => {
    it('should be the core features, then everything it has now and does not lose, once each in catalog order', async () => {
      const data = await review(
        teamDb({
          record: { tier: 'pro' },
          has: ['ai_practice', 'topic_channels', 'practice_planning', 'spray_charts', 'custom_branding', 'player_pro', 'league_management', 'custom_registration_form'],
          preview: preview({ changes: [change('team', TEAM_ID, { lost: ['ai_practice'] })], kept: ['custom_branding'] }),
        }),
        teamInput({ plan: 'starter' }),
      );
      const kept = [Feature.SPRAY_CHARTS, Feature.TOPIC_CHANNELS, Feature.PRACTICE_PLANNING, Feature.CUSTOM_BRANDING, Feature.PLAYER_PRO];
      const catalogOrder = FEATURE_CATALOG.filter(({ key }) => kept.includes(key)).map(({ label }) => label);
      expect(data.keeps).toEqual([...CORE_LABELS, ...catalogOrder]);
    });

    it('should not include what it only gains', async () => {
      const data = await review(
        teamDb({ has: ['parent_access'], preview: preview({ changes: [change('team', TEAM_ID, { gained: ['spray_charts'] })] }) }),
        teamInput({ plan: 'starter' }),
      );
      expect(data.keeps).toEqual([...CORE_LABELS, labelOf(Feature.PARENT_ACCESS)]);
    });

    it('should answer failed, not a guess, when the features cannot be read', async () => {
      const fake = teamDb({ record: { tier: 'pro' }, results: { 'rpc.resolve_entity_features': { error: { message: 'x' } } } });
      expect(await loadPlanChangeReview(fake.db, ACTOR, teamInput({ plan: 'starter' }))).toMatchObject({ ok: false, code: 'failed' });
    });
  });

  it('should let a trial buy a plan, its own tier included, as a subscribe', async () => {
    const trial = { record: { tier: 'pro', status: 'trial' } };
    expect(await review(teamDb(trial), teamInput({ plan: 'pro' }))).toMatchObject({ kind: 'subscribe', takesEffect: 'on_payment' });
    expect(await review(teamDb(trial), teamInput({ plan: 'starter' }))).toMatchObject({ kind: 'subscribe', takesEffect: 'on_payment' });
  });

  // Nothing ends a trial or a hand-set plan by itself, so neither has a date to give.
  it.each([
    ['active', null],
    ['trial', { lines: [], totalCents: 0 }],
  ])('should preview a plan going to Free as Free when its status is %s', async (status, bill) => {
    const fake = teamDb({ record: { tier: 'pro', status } });
    const data = await review(fake, teamInput({ plan: 'free' }));
    expect(data).toMatchObject({ kind: 'cancel', takesEffect: 'by_us', bill });
    expect(previewCalls(fake)[0].payload).toMatchObject({ p_tier: 'free', p_player_pro: false });
  });

  it('should load read-only for a platform admin and not_found for a stranger', async () => {
    expect((await review(teamDb({ platformAdmin: true }), teamInput({ plan: 'pro' }))).readOnly).toBe(true);
    const stranger = teamDb({ results: { 'team_members.select': { data: null } } });
    expect(await loadPlanChangeReview(stranger.db, ACTOR, teamInput({ plan: 'pro' }))).toMatchObject({ ok: false, code: 'not_found' });
    expect(previewCalls(stranger)).toEqual([]);
  });

  it.each([
    ['an error, even with an answer', { ...preview(), error: { message: 'x' } }],
    ['no answer', { data: null }],
    ['an answer in another shape', { data: { refusal: null, kept: [] } }],
  ])('should answer failed, not an empty review, when the preview gives %s', async (_name, result) => {
    const fake = teamDb({ record: { tier: 'pro' }, preview: result as FakeResult });
    expect(await loadPlanChangeReview(fake.db, ACTOR, teamInput({ plan: 'free' }))).toMatchObject({ ok: false, code: 'failed' });
    expect(reportError).toHaveBeenCalledWith('billing.review', expect.anything(), expect.objectContaining({ userId: ACTOR }));
  });

  it.each([{ plan: 'enterprise' }, { plan: 'pro', period: 'weekly' }])('should refuse a bad input (%j)', async (to) => {
    const fake = teamDb({});
    expect(await loadPlanChangeReview(fake.db, ACTOR, teamInput(to))).toMatchObject({ ok: false, code: 'invalid' });
    expect(fake.calls).toEqual([]);
  });
});

describe('loadPlanChangeReview for an organization', () => {
  it('should list each loss of its teams once, league management from its leagues and the registration form from itself', async () => {
    const data = await review(
      orgDb({
        record: { tier: 'pro' },
        preview: preview({
          changes: [
            // An override keeps ai_practice for the teams; a league's own row changes nothing anyone sees.
            change('organization', ORG_ID, { lost: ['custom_registration_form', 'ai_practice', 'league_management'] }),
            change('league', LEAGUE_A, { lost: ['spray_charts', 'league_wide_stats', 'league_management'] }),
            change('league', LEAGUE_B, { lost: ['league_management'] }),
            change('team', 't1', { lost: ['opponent_tracking', 'league_wide_stats'] }),
            change('team', 't2', { lost: ['league_wide_stats', 'league_management'] }),
          ],
        }),
      }),
      orgInput({ plan: 'free' }),
    );
    expect(featuresOf(data.losses)).toEqual([
      Feature.OPPONENT_TRACKING,
      Feature.LEAGUE_WIDE_STATS,
      Feature.LEAGUE_MANAGEMENT,
      Feature.CUSTOM_REGISTRATION_FORM,
    ]);
    expect(data.losses[1].text).toBe('League Stats and Team Comparison are hidden for your teams.');
    expect(data.losses[2].text).toBe(
      "Announcements and sponsors stop showing on your organization's home page and on your leagues' pages. Sponsors also stop showing on your teams' pages, league-owned teams included, except teams that keep custom branding or are in another league with league management. Import and the League links leave the menus, and so do games, fields and the schedule builder for leagues that schedule their own games.",
    );
    expect(data.leaguePlan).toBeNull();
  });

  it('should list no team-level features, lost or gained, when it has leagues but no teams', async () => {
    const rows = (key: 'lost' | 'gained') => [
      change('organization', ORG_ID, { [key]: ['ai_practice'] }),
      change('league', LEAGUE_A, { [key]: ['ai_practice', 'spray_charts', 'player_pro', 'custom_registration_form'] }),
    ];
    const lost = await review(orgDb({ record: { tier: 'pro' }, preview: preview({ changes: rows('lost') }) }), orgInput({ plan: 'free' }));
    expect(lost.losses).toEqual([]);
    const gained = await review(orgDb({ preview: preview({ changes: rows('gained') }) }), orgInput({ plan: 'pro' }));
    expect(gained.gains).toEqual([]);
  });

  it('should take the registration form from its own row only, and league management from a team row too', async () => {
    const lost = ['league_management', 'custom_registration_form'];
    const data = await review(
      orgDb({ record: { tier: 'pro' }, preview: preview({ changes: [change('team', 't1', { lost })] }) }),
      orgInput({ plan: 'free' }),
    );
    expect(featuresOf(data.losses)).toEqual([Feature.LEAGUE_MANAGEMENT]);
  });

  it('should gain Player Pro from a team row', async () => {
    const data = await review(
      orgDb({
        record: { tier: 'all_star' },
        preview: preview({
          changes: [
            change('organization', ORG_ID, { tier_after: 'all_star', gained: ['player_pro'] }),
            change('team', 't1', { tier_after: 'all_star', gained: ['player_pro'] }),
          ],
        }),
      }),
      orgInput({ plan: 'all_star', players: true }),
    );
    expect(data.gains).toEqual([
      { feature: Feature.PLAYER_PRO, label: 'Player Pro', text: descriptionOf(Feature.PLAYER_PRO), data: null },
    ]);
  });

  describe('what an organization keeps', () => {
    const teams = [{ id: 't1', counted: true }, { id: 't2', counted: true }, { id: 'own', counted: false }];
    const keeps = async (has: Record<string, string[]>, over: Record<string, unknown> = {}, list = teams) =>
      (await review(orgDb({ record: { tier: 'pro' }, teams: list, has, preview: preview(over) }), orgInput({ plan: 'starter' }))).keeps.slice(
        CORE_LABELS.length,
      );

    it('should list a team-level feature only when every team on its bill has it and none loses it', async () => {
      const has = { [ORG_ID]: ['ai_practice', 'maxpreps_export'], t1: ['spray_charts', 'topic_channels', 'direct_messages'], t2: ['spray_charts', 'topic_channels'] };
      expect(await keeps(has, { changes: [change('team', 't2', { lost: ['topic_channels'] })] })).toEqual([labelOf(Feature.SPRAY_CHARTS)]);
      // Its own row says nothing about teams, so with none on the bill there is none to keep.
      expect(await keeps(has, {}, [])).toEqual([]);
    });

    it('should take the registration form from itself, and league management from itself and every league', async () => {
      const own = ['custom_registration_form', 'league_management'];
      const both = [labelOf(Feature.LEAGUE_MANAGEMENT), labelOf(Feature.CUSTOM_REGISTRATION_FORM)];
      expect(await keeps({ [ORG_ID]: own, [LEAGUE_A]: own, [LEAGUE_B]: own })).toEqual(both);
      expect(await keeps({ [ORG_ID]: own, [LEAGUE_A]: own })).toEqual([both[1]]);
      expect(await keeps({ [LEAGUE_A]: own, [LEAGUE_B]: own })).toEqual([]);
    });

    it('should not list league management an override keeps for it when one of its leagues is without it', async () => {
      const own = ['league_management'];
      expect(await keeps({ [ORG_ID]: own, [LEAGUE_A]: own }, { kept: own })).toEqual([]);
      expect(await keeps({ [ORG_ID]: own, [LEAGUE_A]: own, [LEAGUE_B]: own }, { kept: own })).toEqual(['League management']);
      // The registration form is the organization's alone, whatever its leagues have.
      expect(await keeps({ [LEAGUE_A]: own }, { kept: ['custom_registration_form'] })).toEqual([labelOf(Feature.CUSTOM_REGISTRATION_FORM)]);
    });

    it('should not list what an override keeps for it when one of its teams is without it', async () => {
      expect(await keeps({ t1: ['custom_branding'] }, { kept: ['custom_branding'] })).toEqual([]);
      expect(await keeps({ t1: ['custom_branding'], t2: ['custom_branding'] }, { kept: ['custom_branding'] })).toEqual(['Custom branding']);
    });
  });

  describe('league management', () => {
    const HOME_ONLY = [change('organization', ORG_ID, { lost: ['league_management'] })];
    const lineOf = (lines: PlanChangeReviewData['losses']) => lines.find((l) => l.feature === Feature.LEAGUE_MANAGEMENT)?.text;

    it('should speak only of the home page and what it shares when every league keeps it', async () => {
      const data = await review(
        orgDb({ record: { tier: 'pro' }, preview: preview({ changes: HOME_ONLY, kept: ['league_management', 'custom_branding'] }) }),
        orgInput({ plan: 'starter' }),
      );
      expect(data.losses.map((l) => l.text)).toEqual([
        "Announcements and sponsors stop showing on your organization's home page, and the ones it shares to your leagues' pages stop showing there.",
      ]);
      expect(data.keeps).toEqual([...CORE_LABELS, 'Custom branding']);
    });

    it('should stay kept for an automatic organization, which has no home page', async () => {
      const fake = orgDb({
        automatic: true,
        leagues: [LEAGUE_A],
        leagueRecord: { tier: 'pro' },
        preview: preview({ changes: HOME_ONLY, kept: ['league_management'] }),
      });
      const data = await review(fake, orgInput({ plan: 'starter' }));
      expect(data.losses).toEqual([]);
      expect(data.keeps).toEqual([...CORE_LABELS, 'League management']);
      expect(reads(fake, 'organizations').map((c) => c.filters)).toEqual([{ id: ORG_ID }]);
    });

    it('should not speak of a home page when an automatic organization and its league both lose it', async () => {
      const changes = [...HOME_ONLY, change('league', LEAGUE_A, { lost: ['league_management'] })];
      const data = await review(
        orgDb({ automatic: true, leagues: [LEAGUE_A], leagueRecord: { tier: 'pro' }, preview: preview({ changes }) }),
        orgInput({ plan: 'free' }),
      );
      expect(lineOf(data.losses)).toMatch(/^Announcements and sponsors stop showing on your leagues' pages\. Sponsors also stop showing on your teams' pages, .+\. Import/);
    });

    it('should count the leagues that lose it when another keeps it through a plan of its own', async () => {
      const league = (id: string, lost: string[]) => change('league', id, { lost });
      const changes = [...HOME_ONLY, league(LEAGUE_A, ['league_management']), league(LEAGUE_B, ['spray_charts'])];
      const data = await review(orgDb({ record: { tier: 'pro' }, preview: preview({ changes }) }), orgInput({ plan: 'starter' }));
      expect(lineOf(data.losses)).toBe(
        "Announcements and sponsors stop showing on your organization's home page and on the pages of 1 of your 2 leagues. The ones your organization shares stop showing on all of your leagues' pages. Sponsors also stop showing on the pages of teams in that league, league-owned teams included, except teams that keep custom branding or are in another league with league management. In that league, Import and the League links leave the menus, and so do games, fields and the schedule builder if it schedules its own games.",
      );
    });

    it('should gain it the same way', async () => {
      const own = change('organization', ORG_ID, { gained: ['league_management'] });
      const league = change('league', LEAGUE_A, { gained: ['league_management'] });
      const gain = async (changes: Change[], automatic = false) =>
        lineOf((await review(orgDb({ automatic, preview: preview({ changes }) }), orgInput({ plan: 'pro' }))).gains);
      const other = change('league', LEAGUE_B, { gained: ['league_management'] });
      expect(await gain([own, league, other])).toMatch(/on your organization's home page and your leagues' pages/);
      expect(await gain([own, league])).toMatch(/^Announcements and sponsors on your organization's home page and the pages of 1 of your 2 leagues,/);
      expect(await gain([own])).toMatch(/^Announcements and sponsors on your organization's home page, which/);
      expect(await gain([own, league, other], true)).toMatch(/^Announcements and sponsors on your leagues' pages/);
      expect(await gain([own], true)).toBeUndefined();
    });

    it.each([
      ['cannot be read', { data: { auto_created: true }, error: { message: 'x' } }],
      ['is gone', { data: null }],
    ])('should answer failed when the organization %s', async (_name, organization) => {
      const fake = orgDb({ record: { tier: 'pro' }, preview: preview({ changes: HOME_ONLY }), results: { 'organizations.select': organization } });
      expect(await loadPlanChangeReview(fake.db, ACTOR, orgInput({ plan: 'free' }))).toMatchObject({ ok: false, code: 'failed' });
    });
  });

  describe('sponsors on team pages', () => {
    const LM = 'league_management';
    // What each step really changes, in catalog order.
    const ALL_STAR_TEAM = ['opponent_tracking', 'league_wide_stats', 'ai_practice', 'custom_branding'];
    const PRO_TEAM = ['spray_charts', 'unlimited_staff', 'topic_channels', 'direct_messages', 'push_notifications'];
    const STARTER_TEAM = ['unlimited_games', 'tournaments', 'facilities', 'parent_access'];
    const BRANDING_KEPT = "Your teams' logos and colors stay, but they can't be changed.";
    const BRANDING_ADDED = "Add or change your teams' logos and colors.";
    const TEAMS_STOP =
      "Sponsors also stop showing on your teams' pages, league-owned teams included, except teams that keep custom branding or are in another league with league management.";
    const TEAMS_CAN = "and sponsors on your teams' pages, league-owned teams included.";

    interface Step {
      from: string;
      to: string;
      key: 'gained' | 'lost';
      team: string[];
      /** The leagues whose league management changes, and those that have it today. */
      changing?: string[];
      today?: string[];
      home?: boolean;
      automatic?: boolean;
      /** The teams whose features change, each with every league it is in; one in League A unless given. */
      members?: Record<string, string[]>;
      results?: Results;
    }

    const IN_LEAGUE_A = { t1: [LEAGUE_A] };

    function stepDb(step: Step) {
      const { from, to, key, team, changing = [], today = [], home = changing.length > 0, automatic, members = IN_LEAGUE_A } = step;
      const tiers = { tier_before: from, tier_after: to };
      const leagues = automatic ? [LEAGUE_A] : [LEAGUE_A, LEAGUE_B];
      const record = from === 'free' ? {} : automatic ? { leagueRecord: { tier: from } } : { record: { tier: from } };
      return orgDb({
        ...record,
        automatic,
        leagues,
        teams: Object.keys(members).map((id) => ({ id, counted: true })),
        has: Object.fromEntries(today.map((id) => [id, [LM]])),
        preview: preview({
          changes: [
            change('organization', ORG_ID, { ...tiers, [key]: [...team, ...(home ? [LM] : [])] }),
            ...leagues.map((id) => change('league', id, { ...tiers, [key]: [...team, ...(changing.includes(id) ? [LM] : [])] })),
            ...Object.entries(members).map(([id, leagueIds]) =>
              change('team', id, { ...tiers, [key]: [...team, ...(leagueIds.some((league) => changing.includes(league)) ? [LM] : [])] })),
          ],
        }),
        results: {
          'league_members.select': {
            data: Object.entries(members).flatMap(([team_id, leagueIds]) => leagueIds.map((league_id) => ({ team_id, league_id }))),
          },
          ...step.results,
        },
      });
    }

    async function sponsorLines(step: Step) {
      const data = await review(stepDb(step), orgInput({ plan: step.to }));
      const lines = step.key === 'lost' ? data.losses : data.gains;
      const textOf = (feature: Feature) => lines.find((line) => line.feature === feature)?.text;
      return { management: textOf(Feature.LEAGUE_MANAGEMENT), branding: textOf(Feature.CUSTOM_BRANDING) };
    }

    const BOTH_LEAGUES = [LEAGUE_A, LEAGUE_B];

    it.each([
      ['starter', STARTER_TEAM],
      ['pro', [...STARTER_TEAM, ...PRO_TEAM]],
    ])('should stop from %s to Free, with league management', async (from, team) => {
      const { management, branding } = await sponsorLines({ from, to: 'free', key: 'lost', team, changing: BOTH_LEAGUES, today: BOTH_LEAGUES });
      expect(management).toContain(TEAMS_STOP);
      expect(branding).toBeUndefined();
    });

    it.each([
      ['starter', STARTER_TEAM],
      ['pro', [...STARTER_TEAM, ...PRO_TEAM]],
    ])('should be gained from Free to %s, with league management', async (to, team) => {
      const { management, branding } = await sponsorLines({ from: 'free', to, key: 'gained', team, changing: BOTH_LEAGUES });
      expect(management).toContain(TEAMS_CAN);
      expect(branding).toBeUndefined();
    });

    it.each([
      ['starter', [...PRO_TEAM, ...ALL_STAR_TEAM]],
      ['pro', ALL_STAR_TEAM],
    ])('should not change between All-Star and %s, since the leagues keep league management', async (other, team) => {
      const lost = await sponsorLines({ from: 'all_star', to: other, key: 'lost', team, today: BOTH_LEAGUES });
      expect(lost).toEqual({ management: undefined, branding: BRANDING_KEPT });
      const gained = await sponsorLines({ from: other, to: 'all_star', key: 'gained', team, today: BOTH_LEAGUES });
      expect(gained).toEqual({ management: undefined, branding: BRANDING_ADDED });
    });

    it('should be told once between Free and All-Star, where both change', async () => {
      const team = [...STARTER_TEAM, ...PRO_TEAM, ...ALL_STAR_TEAM];
      const lost = await sponsorLines({ from: 'all_star', to: 'free', key: 'lost', team, changing: BOTH_LEAGUES, today: BOTH_LEAGUES });
      expect(lost.management).toContain(TEAMS_STOP);
      expect(lost.branding).toBe(BRANDING_KEPT);
      const gained = await sponsorLines({ from: 'free', to: 'all_star', key: 'gained', team, changing: BOTH_LEAGUES });
      expect(gained.management).toContain(TEAMS_CAN);
      expect(gained.branding).toBe(BRANDING_ADDED);
    });

    it('should be told the same way to an automatic organization with one league', async () => {
      const one = { automatic: true, changing: [LEAGUE_A] };
      const lost = await sponsorLines({ from: 'pro', to: 'free', key: 'lost', team: PRO_TEAM, today: [LEAGUE_A], ...one });
      expect(lost.management).toContain(`Announcements and sponsors stop showing on your leagues' pages. ${TEAMS_STOP}`);
      const gained = await sponsorLines({ from: 'free', to: 'pro', key: 'gained', team: PRO_TEAM, ...one });
      expect(gained.management).toContain(`Announcements and sponsors on your leagues' pages, ${TEAMS_CAN}`);
    });

    it('should follow the leagues that change, when another keeps league management', async () => {
      const { management, branding } = await sponsorLines({
        from: 'all_star', to: 'free', key: 'lost', team: ALL_STAR_TEAM, changing: [LEAGUE_A], today: BOTH_LEAGUES,
      });
      expect(management).toContain('Sponsors also stop showing on the pages of teams in that league, league-owned teams included, except');
      expect(branding).toBe(BRANDING_KEPT);
    });

    it('should change with custom branding in a league kept without league management', async () => {
      const members = { a1: [LEAGUE_A], b1: [LEAGUE_B], b2: [LEAGUE_B], both: [LEAGUE_A, LEAGUE_B] };
      const lost = await sponsorLines({ from: 'all_star', to: 'pro', key: 'lost', team: ALL_STAR_TEAM, today: [LEAGUE_A], members });
      expect(lost.branding).toBe(`${BRANDING_KEPT} Sponsors stop showing on the pages of 2 teams in leagues without league management.`);
      const gained = await sponsorLines({ from: 'free', to: 'all_star', key: 'gained', team: ALL_STAR_TEAM, changing: [LEAGUE_A], members });
      expect(gained.management).toContain('and sponsors on the pages of teams in that league, league-owned teams included.');
      expect(gained.branding).toBe(`${BRANDING_ADDED} Sponsors can also show on the pages of 2 teams in leagues without league management.`);
    });

    it('should not speak of a league without league management when none of its teams changes', async () => {
      // League B has league management forced off; its team keeps custom branding through a plan of its own.
      const step: Step = { from: 'all_star', to: 'pro', key: 'lost', team: ALL_STAR_TEAM, today: [LEAGUE_A] };
      expect((await sponsorLines(step)).branding).toBe(BRANDING_KEPT);
      expect((await sponsorLines({ ...step, from: 'pro', to: 'all_star', key: 'gained' })).branding).toBe(BRANDING_ADDED);
    });

    it("should count a team's leagues outside the organization", async () => {
      const step: Step = { from: 'all_star', to: 'pro', key: 'lost', team: ALL_STAR_TEAM, members: { t1: [LEAGUE_B, 'outside'] } };
      expect((await sponsorLines({ ...step, today: [LEAGUE_A, 'outside'] })).branding).toBe(BRANDING_KEPT);
      expect((await sponsorLines({ ...step, today: [LEAGUE_A] })).branding).toBe(
        `${BRANDING_KEPT} Sponsors stop showing on the page of 1 team in a league without league management.`,
      );
    });

    it("should read no memberships when all of the organization's leagues have league management, and fail when they can't be read", async () => {
      const step: Step = { from: 'all_star', to: 'pro', key: 'lost', team: ALL_STAR_TEAM };
      const managed = stepDb({ ...step, today: BOTH_LEAGUES });
      await review(managed, orgInput({ plan: 'pro' }));
      expect(reads(managed, 'league_members')).toHaveLength(0);
      const unread = stepDb({ ...step, today: [LEAGUE_A], results: { 'league_members.select': { error: { message: 'boom' } } } });
      expect(await loadPlanChangeReview(unread.db, ACTOR, orgInput({ plan: 'pro' }))).toMatchObject({ ok: false, code: 'failed' });
    });

    it("should answer failed, not a guess, when a league's features come back empty", async () => {
      const onlyLeagueA: FakeResultFor = (call) => {
        const { p_entity_ids: ids } = call.payload as { p_entity_ids: string[] };
        return resolver({ [LEAGUE_A]: [LM] })({ ...call, payload: { p_entity_ids: ids.filter((id) => id !== LEAGUE_B) } });
      };
      const fake = stepDb({ from: 'all_star', to: 'pro', key: 'lost', team: ALL_STAR_TEAM, results: { 'rpc.resolve_entity_features': onlyLeagueA } });
      expect(await loadPlanChangeReview(fake.db, ACTOR, orgInput({ plan: 'pro' }))).toMatchObject({ ok: false, code: 'failed' });
    });
  });

  it('should name at most ten affected leagues and teams, count them all, and count the teams left alone', async () => {
    const teams = Array.from({ length: 12 }, (_, i) => `Team ${String(i).padStart(2, '0')}`);
    const data = await review(
      orgDb({
        record: { tier: 'pro' },
        // Team 11 pays for its own plan but loses Player Pro here, so it is affected.
        teams: [...teams.map((id) => ({ id, counted: id !== 'Team 11' })), { id: 'own1', counted: false }, { id: 'own2', counted: false }],
        preview: preview({
          changes: [
            change('organization', ORG_ID, { name: 'Valley', lost: ['ai_practice'] }),
            change('league', LEAGUE_A, { name: 'North', lost: ['ai_practice'] }),
            ...teams.map((id) => change('team', id, { lost: ['ai_practice'] })),
            change('team', 'same', { tier_before: 'pro', tier_after: 'pro' }),
          ],
        }),
      }),
      orgInput({ plan: 'starter' }),
    );
    expect(data.affected).toEqual({ names: ['North', ...teams.slice(0, 9)], total: 13, unaffected: 2 });
  });

  it('should bill the teams on its bill at the list price', async () => {
    const teams = [{ id: 't1', counted: true }, { id: 't2', counted: true }, { id: 'own', counted: false }];
    const data = await review(orgDb({ teams }), orgInput({ plan: 'starter' }));
    expect(data.bill?.lines).toEqual([
      { kind: 'base', label: 'League base fee', quantity: 1, unitCents: 1999, totalCents: 1999 },
      { kind: 'teams', label: 'Teams', quantity: 2, unitCents: 199, totalCents: 398 },
    ]);
  });

  it('should bill the base fee once for an organization with two leagues', async () => {
    const teams = [
      { id: 't1', counted: true },
      { id: 't2', counted: true, league: LEAGUE_B },
      { id: 't3', counted: true, league: LEAGUE_B },
    ];
    const changes = [change('league', LEAGUE_A), change('league', LEAGUE_B)];
    const data = await review(orgDb({ teams, preview: preview({ changes }) }), orgInput({ plan: 'pro' }));
    expect(data.bill).toEqual({
      lines: [
        { kind: 'base', label: 'League base fee', quantity: 1, unitCents: 2999, totalCents: 2999 },
        { kind: 'teams', label: 'Teams', quantity: 3, unitCents: 299, totalCents: 897 },
      ],
      totalCents: 3896,
    });
  });

  it('should bill the base fee and one team when every team pays for its own plan', async () => {
    const teams = [{ id: 'own1', counted: false }, { id: 'own2', counted: false }];
    const data = await review(orgDb({ teams }), orgInput({ plan: 'starter' }));
    expect(data.bill?.lines.map((line) => [line.kind, line.quantity])).toEqual([['base', 1], ['teams', 1]]);
    expect(data.bill?.totalCents).toBe(2198);
  });

  it('should add up facts over the teams losing the feature only, past one page of staff', async () => {
    const staff = (team: string, n: number) =>
      Array.from({ length: n }, (_, i) => ({ team_id: team, user_id: `${team}-${i}`, role: 'assistant_coach' }));
    const parents = Array.from({ length: 1000 }, (_, i) => ({ team_id: 't1', user_id: `m${i}`, role: 'parent' }));
    const fake = orgDb({
      record: { tier: 'starter' },
      preview: preview({
        changes: [
          change('league', LEAGUE_A, { lost: ['unlimited_staff', 'player_documents'] }),
          change('team', 't1', { lost: ['unlimited_staff', 'player_documents'] }),
          change('team', 't2', { lost: ['unlimited_staff'] }),
          change('team', 't3', { lost: ['unlimited_staff'] }),
          change('team', 't4', { lost: ['spray_charts'] }),
        ],
      }),
      results: {
        'team_members.select': { data: [...parents, ...staff('t1', 3), ...staff('t2', 2), ...staff('t3', 2)] },
        'team_invitations.select': { data: [{ team_id: 't2', email: 'a@x.test', role: 'scorekeeper' }] },
        'user_profiles.select': (call) => (call.filters.id === ACTOR ? { data: { is_platform_admin: false } } : { data: [] }),
        'player_documents.select': { count: 40 },
      },
    });
    const data = await review(fake, orgInput({ plan: 'free' }));
    expect(data.losses.find((l) => l.feature === Feature.UNLIMITED_STAFF)?.text).toMatch(/^2 teams have 3 or more coaching staff/);
    expect(data.losses.find((l) => l.feature === Feature.PLAYER_DOCUMENTS)?.data).toBe('Kept. 40 documents stay saved.');
    expect(reads(fake, 'team_members').map((c) => [c.filters.team_id, c.range])).toEqual([
      [['t1', 't2', 't3'], [0, 999]],
      [['t1', 't2', 't3'], [1000, 1999]],
    ]);
    expect(reads(fake, 'player_documents').map((c) => c.filters.team_id)).toEqual([['t1']]);
  });

  it('should add up counts over more teams than one request holds', async () => {
    const teams = Array.from({ length: 250 }, (_, i) => `t${i}`);
    const fake = orgDb({
      record: { tier: 'starter' },
      preview: preview({ changes: teams.map((id) => change('team', id, { lost: ['topic_channels'] })) }),
      results: { 'channels.select': (call) => ({ count: (call.filters.team_id as string[]).length }) },
    });
    const data = await review(fake, orgInput({ plan: 'free' }));
    expect(data.losses[0].data).toBe('Kept. 250 channels stay saved.');
  });

  it('should take the grace period of the record behind the plan, which one league holds for its organization', async () => {
    const fake = orgDb({
      leagues: [LEAGUE_A],
      leagueRecord: { tier: 'pro', includes_player_pro: true, player_pro_grace_days: 10 },
      preview: preview({ players_losing: 2 }),
    });
    expect((await review(fake, orgInput({ plan: 'starter' }))).playersLosing).toEqual({ timing: 'later', count: 2, graceDays: 10 });
    const several = orgDb({ record: { tier: 'pro', includes_player_pro: true, player_pro_grace_days: 60 }, leagueRecord: { tier: 'pro', includes_player_pro: true, player_pro_grace_days: 90 }, preview: preview({ players_losing: 2 }) });
    expect((await review(several, orgInput({ plan: 'starter' }))).playersLosing).toEqual({ timing: 'later', count: 2, graceDays: 60 });
  });

  it.each([
    [{ hint: 'leagues_have_paid_plans', detail: 'B' }, /^End these leagues' own plans first: B\.$/],
    [{ hint: 'leagues_have_paid_plans', detail: null }, /^End your leagues' own plans first\.$/],
    [{ hint: 'organization_plan_required', detail: null }, /organization needs a paid plan first/],
    [{ hint: 'something_new', detail: 'internal' }, /^This change can't be made here\. Contact us/],
  ])('should say why a refused change is unavailable (%j) with every list empty', async (refusal, sentence) => {
    const data = await review(
      orgDb({
        record: { tier: 'pro' },
        teams: [{ id: 't1', counted: false }],
        preview: preview({ refusal, kept: ['custom_branding'], changes: [change('team', 't1', { lost: PRO_ONLY })], players_losing: 4 }),
      }),
      orgInput({ plan: 'free' }),
    );
    expect(data.unavailable).toMatch(sentence);
    expect(data).toMatchObject({ gains: [], losses: [], keeps: [], playersLosing: null, bill: null });
    expect(data.affected).toEqual({ names: [], total: 0, unaffected: 0 });
  });
});

describe('Stripe plan review', () => {
  const oldEnv = process.env;
  beforeEach(() => {
    process.env = {
      ...oldEnv,
      BILLING_PAGE_ENABLED: 'true',
      STRIPE_BILLING_ENABLED: 'true', STRIPE_MODE: 'test',
      STRIPE_SECRET_KEY: 'sk_test_example', STRIPE_WEBHOOK_SECRET: 'whsec_example',
      STRIPE_PORTAL_CONFIGURATION_ID: 'bpc_example',
      STRIPE_TEAM_STARTER_PRICE_ID: 'price_starter',
      STRIPE_TEAM_PRO_PRICE_ID: 'price_pro',
      STRIPE_TEAM_ALL_STAR_PRICE_ID: 'price_all_star',
      NEXT_PUBLIC_SUPABASE_URL: 'http://localhost:54321',
    };
  });
  afterEach(() => { process.env = oldEnv; });

  it('offers hosted checkout only for a reviewed monthly team subscription', async () => {
    const fake = teamDb({ results: { 'stripe_team_billing.select': { data: null } } });
    const result = await review(fake, teamInput({ plan: 'starter' }));
    expect(result).toMatchObject({ stripeAction: true, kind: 'subscribe', confirmation: expect.any(String) });
    expect(result.bill?.totalCents).toBe(399);
  });

  it('offers a reviewed change for an existing Stripe-owned plan', async () => {
    const fake = teamDb({
      record: { tier: 'starter' },
      results: { 'stripe_team_billing.select': { data: {
        stripe_subscription_id: 'sub_example', stripe_customer_id: null, stripe_status: 'active',
      } } },
    });
    const result = await review(fake, teamInput({ plan: 'pro' }));
    expect(result).toMatchObject({ stripeAction: true, kind: 'upgrade', isManaged: false, confirmation: expect.any(String) });
    expect(result.bill?.totalCents).toBe(599);
  });

  it('refuses a new reviewed change until the scheduled cancellation is undone', async () => {
    const fake = teamDb({ record: { tier: 'starter' }, results: { 'stripe_team_billing.select': { data: {
      stripe_subscription_id: 'sub_example', stripe_customer_id: null, stripe_status: 'active', cancel_at_period_end: true,
    } } } });
    const result = await review(fake, teamInput({ plan: 'pro' }));
    expect(result.stripeAction).toBeUndefined();
    expect(result.unavailable).toContain('Remove the scheduled change');
  });

  it('keeps annual plans and manually managed paid plans on the contact path', async () => {
    const fake = teamDb({ results: { 'stripe_team_billing.select': { data: null } } });
    const annual = await review(fake, teamInput({ plan: 'starter', period: 'yearly' }));
    expect(annual.stripeAction).toBeUndefined();
    const manual = await review(teamDb({ record: { tier: 'starter' }, results: { 'stripe_team_billing.select': { data: null } } }), teamInput({ plan: 'pro' }));
    expect(manual.stripeAction).toBeUndefined();
  });
});
