import { fakeDb, type FakeCall, type FakeResult } from '../../__tests__/fake-db';
import { loadBilling } from '../load-billing';

const TEAM_ID = '44444444-4444-4444-8444-444444444444';
const ORG_ID = '11111111-1111-4111-8111-111111111111';
const LEAGUE_A = '55555555-5555-4555-8555-555555555555';
const LEAGUE_B = '66666666-6666-4666-8666-666666666666';
const ACTOR = 'actor-1';

type PlanRow = {
  tier: string;
  status?: string;
  trial_ends_at?: string | null;
  includes_player_pro?: boolean;
  player_pro_grace_days?: number;
};

interface Scenario {
  team?: PlanRow;
  /** `payer` is the organization whose plan the league has; the league pays without one. */
  leagues?: Array<{ id: string; name: string; tier: string; payer?: string }>;
  /** The tournament the team was made for; it decides the tier only when the team's own and its league's plans are lower. */
  tournament?: string;
  players?: Array<{ user_id: string | null; is_active?: boolean; is_guest_only?: boolean }>;
  /** Rows entity_feature_covering_plans answers for the team's Player Pro. */
  coveringPlayerPro?: Array<{ owner_type?: string; owner_name: string; by_tier: boolean; by_addon: boolean }>;
  /** A past due Pro record, which a read for active and trial records must not return. */
  pastDuePro?: boolean;
}

const PLAYER_PRO = 'player_pro';

/** What `entity_plans` answers for the team: its own plan, else its league's, with a tournament raising Free to Starter. */
function teamPlan({ team, leagues = [], tournament }: Scenario) {
  const league = leagues.find((l) => l.tier !== 'free');
  const own = team && { tier: team.tier, source_entity_type: 'team', source_entity_id: TEAM_ID, source_name: 'Hawks' };
  const decided = own ?? (league && { tier: league.tier, source_entity_type: 'league', source_entity_id: league.id, source_name: league.name });
  if (tournament && (!decided || decided.tier === 'free')) {
    return { tier: 'starter', source_entity_type: 'tournament', source_entity_id: 'tournament-1', source_name: tournament };
  }
  return decided ?? { tier: 'free', source_entity_type: null, source_entity_id: null, source_name: null };
}

function teamDb(scenario: Scenario, results: Record<string, FakeResult> = {}) {
  const leagues = scenario.leagues ?? [];
  const leaguePlans = leagues.map((l) => ({
    entity_id: l.id,
    tier: l.tier,
    status: 'active',
    source_entity_type: l.payer ? 'organization' : 'league',
    source_entity_id: l.payer ? ORG_ID : l.id,
    source_name: l.payer ?? l.name,
  }));
  return fakeDb({
    'user_profiles.select': { data: { is_platform_admin: false } },
    'teams.select': { data: { id: TEAM_ID, name: 'Hawks' } },
    'team_members.select': { data: { role: 'head_coach' } },
    'subscriptions.select': (call: FakeCall) => {
      if (call.filters.entity_type !== 'team') return { data: [] };
      const rows = scenario.team ? [{ entity_type: 'team', team_id: TEAM_ID, status: 'active', ...scenario.team }] : [];
      if (scenario.pastDuePro) rows.push({ entity_type: 'team', team_id: TEAM_ID, tier: 'pro', status: 'past_due' });
      const allowed = call.filters.status as string[];
      return { data: rows.filter((row) => allowed.includes(row.status)) };
    },
    'rpc.entity_feature_covering_plans': { data: scenario.coveringPlayerPro ?? [] },
    'league_members.select': { data: leagues.map((l) => ({ league_id: l.id, leagues: { name: l.name } })) },
    'rpc.entity_plans': (call: FakeCall) =>
      (call.payload as { p_entity_type: string }).p_entity_type === 'team'
        ? { data: [{ entity_id: TEAM_ID, ...teamPlan(scenario) }] }
        : { data: leaguePlans },
    'tournaments.select': { data: scenario.tournament ? { name: scenario.tournament } : null },
    'player_team_memberships.select': {
      data: (scenario.players ?? []).map((p) => ({ players: { is_active: true, is_guest_only: false, ...p } })),
    },
    ...results,
  });
}

async function loadTeam(scenario: Scenario) {
  return (await loadTeamWithCalls(scenario)).data;
}

async function loadTeamWithCalls(scenario: Scenario) {
  process.env.BILLING_PAGE_ENABLED = 'true';
  const { db, calls } = teamDb(scenario);
  const result = await loadBilling(db, ACTOR, { type: 'team', id: TEAM_ID });
  if (!result.ok) throw new Error(result.error);
  return { data: result.data, calls };
}

describe('loadBilling for a team', () => {
  afterAll(() => {
    delete process.env.BILLING_PAGE_ENABLED;
  });

  it('should read free when the team has no record and no league', async () => {
    const data = await loadTeam({});
    expect(data.state).toEqual({ kind: 'free' });
    expect(data.current).toEqual({ tier: 'free', period: 'monthly', playerProfiles: false });
    expect(data.teams).toEqual({ counted: 1, list: [] });
  });

  it('should read free for its own Free record with no league', async () => {
    expect((await loadTeam({ team: { tier: 'free' } })).state).toEqual({ kind: 'free' });
  });

  it('should read managed for an active paid record', async () => {
    const data = await loadTeam({ team: { tier: 'pro' } });
    expect(data.state).toEqual({ kind: 'managed' });
    expect(data.current.tier).toBe('pro');
  });

  it('should read trial with its end date for a trial record', async () => {
    const data = await loadTeam({ team: { tier: 'pro', status: 'trial', trial_ends_at: '2027-01-31T00:00:00Z' } });
    expect(data.state).toEqual({ kind: 'trial', endsAt: '2027-01-31T00:00:00Z' });
  });

  it('should read covered by the highest league plan when the team has no record', async () => {
    const data = await loadTeam({
      leagues: [
        { id: LEAGUE_A, name: 'Valley Starter', tier: 'starter' },
        { id: LEAGUE_B, name: 'Valley Pro', tier: 'pro' },
      ],
    });
    expect(data.state).toEqual({ kind: 'covered', by: 'Valley Pro', tier: 'pro' });
    expect(data.current.tier).toBe('pro');
  });

  it('should break league ties by name', async () => {
    const data = await loadTeam({
      leagues: [
        { id: LEAGUE_B, name: 'Zeta', tier: 'pro' },
        { id: LEAGUE_A, name: 'Alpha', tier: 'pro' },
      ],
    });
    expect(data.state).toMatchObject({ kind: 'covered', by: 'Alpha' });
  });

  it('should name the organization that pays for the league plan, and the league it comes through', async () => {
    const league = { id: LEAGUE_A, name: 'Valley Pro', tier: 'pro', payer: 'Riverside Baseball' };
    const paid = { by: 'Riverside Baseball', via: 'Valley Pro', tier: 'pro' };
    expect((await loadTeam({ leagues: [league] })).state).toEqual({ kind: 'covered', ...paid });
    expect((await loadTeam({ team: { tier: 'free' }, leagues: [league] })).state).toEqual({ kind: 'held_back', ...paid, canUseLeaguePlan: true });
    // A one-league organization is named after its league.
    const automatic = await loadTeam({ leagues: [{ ...league, payer: 'Valley Pro' }] });
    expect(automatic.state).toStrictEqual({ kind: 'covered', by: 'Valley Pro', tier: 'pro' });
  });

  it("should name a league's own plan before an organization's of the same tier, as the resolver does", async () => {
    const data = await loadTeam({
      leagues: [
        { id: LEAGUE_A, name: 'Alpha', tier: 'pro', payer: 'Able Org' },
        { id: LEAGUE_B, name: 'Zeta', tier: 'pro' },
      ],
    });
    expect(data.state).toMatchObject({ by: 'Zeta' });
  });

  it('should read held back, without the league plan on offer, for its own Starter in a Pro league', async () => {
    const data = await loadTeam({ team: { tier: 'starter' }, leagues: [{ id: LEAGUE_A, name: 'Valley Pro', tier: 'pro' }] });
    expect(data.state).toEqual({ kind: 'held_back', by: 'Valley Pro', tier: 'pro', canUseLeaguePlan: false });
    expect(data.current.tier).toBe('starter');
  });

  it('should read held back, with the league plan on offer, for its own Free in a Pro league', async () => {
    const data = await loadTeam({ team: { tier: 'free' }, leagues: [{ id: LEAGUE_A, name: 'Valley Pro', tier: 'pro' }] });
    expect(data.state).toEqual({ kind: 'held_back', by: 'Valley Pro', tier: 'pro', canUseLeaguePlan: true });
    expect(data.current.tier).toBe('free');
  });

  it('should read held back for a trial record the league outranks', async () => {
    const data = await loadTeam({ team: { tier: 'starter', status: 'trial' }, leagues: [{ id: LEAGUE_A, name: 'Valley Pro', tier: 'pro' }] });
    expect(data.state).toMatchObject({ kind: 'held_back', canUseLeaguePlan: false });
  });

  it('should keep its own plan managed when the league has the same tier', async () => {
    const data = await loadTeam({ team: { tier: 'pro' }, leagues: [{ id: LEAGUE_A, name: 'Valley Pro', tier: 'pro' }] });
    expect(data.state).toEqual({ kind: 'managed', fallback: { by: 'Valley Pro', tier: 'pro' } });
  });

  it.each([
    ['active', { kind: 'managed' }],
    ['trial', { kind: 'trial', endsAt: null }],
  ])("should carry the league plan its own higher %s plan would fall back to", async (status, state) => {
    const data = await loadTeam({ team: { tier: 'pro', status }, leagues: [{ id: LEAGUE_A, name: 'Valley', tier: 'starter', payer: 'Riverside' }] });
    expect(data.state).toEqual({ ...state, fallback: { by: 'Riverside', via: 'Valley', tier: 'starter' } });
    expect((await loadTeam({ team: { tier: 'pro', status } })).state).toStrictEqual(state);
  });

  describe('a team made for a tournament', () => {
    const tournament = 'July Cup';

    it.each<[string, Scenario]>([
      ['no plan of its own', { tournament }],
      ['only a Free record', { tournament, team: { tier: 'free' } }],
      ['only a Free record, in a league with the same Starter', { tournament, team: { tier: 'free' }, leagues: [{ id: LEAGUE_A, name: 'Valley', tier: 'starter' }] }],
      ['a league on Free', { tournament, leagues: [{ id: LEAGUE_A, name: 'Valley', tier: 'free' }] }],
    ])('should be covered by the tournament with %s', async (_name, scenario) => {
      const data = await loadTeam(scenario);
      expect(data.state).toStrictEqual({ kind: 'covered', by: 'July Cup', tier: 'starter' });
      expect(data.current).toEqual({ tier: 'starter', period: 'monthly', playerProfiles: false });
    });

    it("should be covered by its league when that gives as much or more", async () => {
      for (const tier of ['starter', 'pro']) {
        const data = await loadTeam({ tournament, leagues: [{ id: LEAGUE_A, name: 'Valley', tier }] });
        expect(data.state).toStrictEqual({ kind: 'covered', by: 'Valley', tier });
      }
    });

    it.each(['pro', 'all_star'])('should be on Starter while its own Free record holds it back from a league on %s', async (tier) => {
      const team = { tier: 'free', includes_player_pro: true };
      const data = await loadTeam({ tournament, team, leagues: [{ id: LEAGUE_A, name: 'Valley', tier }] });
      expect(data.state).toStrictEqual({ kind: 'held_back', by: 'Valley', tier, canUseLeaguePlan: true });
      expect(data.current).toEqual({ tier: 'starter', period: 'monthly', playerProfiles: true });
    });

    it('should keep the player profiles its own Free record includes', async () => {
      const data = await loadTeam({ tournament, team: { tier: 'free', includes_player_pro: true } });
      expect(data.current).toEqual({ tier: 'starter', period: 'monthly', playerProfiles: true });
    });

    it.each([
      ['active', { kind: 'managed' }],
      ['trial', { kind: 'trial', endsAt: null }],
    ])("should fall back to the tournament when its own %s plan ends", async (status, state) => {
      const fallback = { by: 'July Cup', tier: 'starter', fromTournament: true };
      const { data, calls } = await loadTeamWithCalls({ tournament, team: { tier: 'pro', status } });
      expect(data.state).toStrictEqual({ ...state, fallback });
      expect(data.current.tier).toBe('pro');
      const read = calls.find((c) => c.table === 'tournaments');
      expect(read?.filters).toEqual({ 'tournament_teams.team_id': TEAM_ID, 'tournament_teams.is_tournament_only': true });
      expect(read?.orders).toEqual(['start_date', 'id']);
    });

    it('should fall back to its league before the tournament', async () => {
      const data = await loadTeam({ tournament, team: { tier: 'pro' }, leagues: [{ id: LEAGUE_A, name: 'Valley', tier: 'starter' }] });
      expect(data.state).toStrictEqual({ kind: 'managed', fallback: { by: 'Valley', tier: 'starter' } });
    });

    it('should answer failed when the tournament cannot be read', async () => {
      process.env.BILLING_PAGE_ENABLED = 'true';
      const { db } = teamDb({ team: { tier: 'pro' } }, { 'tournaments.select': { error: { message: 'x' } } });
      expect(await loadBilling(db, ACTOR, { type: 'team', id: TEAM_ID })).toMatchObject({ ok: false, code: 'failed' });
    });
  });

  it('should read free for its own Free record in leagues that are all Free', async () => {
    const data = await loadTeam({ team: { tier: 'free' }, leagues: [{ id: LEAGUE_A, name: 'Valley', tier: 'free' }] });
    expect(data.state).toEqual({ kind: 'free' });
  });

  it('should read enterprise as All-Star', async () => {
    const data = await loadTeam({ team: { tier: 'enterprise' } });
    expect(data.current.tier).toBe('all_star');
    const covered = await loadTeam({ leagues: [{ id: LEAGUE_A, name: 'Valley', tier: 'enterprise' }] });
    expect(covered.state).toEqual({ kind: 'covered', by: 'Valley', tier: 'all_star' });
  });

  it('should read free for a past due record, which does not count', async () => {
    const data = await loadTeam({ pastDuePro: true });
    expect(data.state).toEqual({ kind: 'free' });
    expect(data.current.tier).toBe('free');
  });

  it('should follow includes_player_pro for the player profiles of the current plan', async () => {
    expect((await loadTeam({ team: { tier: 'pro', includes_player_pro: true } })).current.playerProfiles).toBe(true);
    expect((await loadTeam({ team: { tier: 'pro', includes_player_pro: false } })).current.playerProfiles).toBe(false);
  });

  it('should carry the grace days of its own record, null without one', async () => {
    expect((await loadTeam({ team: { tier: 'pro', includes_player_pro: true, player_pro_grace_days: 45 } })).playerProGraceDays).toBe(45);
    expect((await loadTeam({})).playerProGraceDays).toBeNull();
  });

  it('should count distinct logins of active, non-guest players', async () => {
    const data = await loadTeam({
      players: [
        { user_id: 'u1' },
        { user_id: 'u1' },
        { user_id: 'u2' },
        { user_id: null },
        { user_id: 'u3', is_active: false },
        { user_id: 'u4', is_guest_only: true },
      ],
    });
    expect(data.players).toBe(2);
  });

  it('should offer no player profiles add-on a covered team already has by tier or add-on', async () => {
    const league = { id: LEAGUE_A, name: 'Valley Pro', tier: 'pro' };
    const byAddon = await loadTeamWithCalls({ leagues: [league], coveringPlayerPro: [{ owner_name: 'Riverside', by_tier: false, by_addon: true }] });
    expect(byAddon.data.current.playerProfiles).toBe(true);
    expect(byAddon.data.playerProfilesFrom).toBe('Riverside');
    const byTier = await loadTeam({ leagues: [league], coveringPlayerPro: [{ owner_name: 'Valley Pro', by_tier: true, by_addon: false }] });
    expect(byTier.current.playerProfiles).toBe(true);
    const without = await loadTeamWithCalls({ leagues: [league], coveringPlayerPro: [] });
    expect(without.data.current.playerProfiles).toBe(false);
    expect(without.data.playerProfilesFrom).toBeUndefined();
    expect(without.calls.find((c) => c.table === 'rpc.entity_feature_covering_plans')?.payload).toEqual({
      p_entity_type: 'team',
      p_entity_ids: [TEAM_ID],
      p_feature: PLAYER_PRO,
    });
  });

  it.each<[string, Scenario]>([
    ['free', { team: { tier: 'free' }, leagues: [{ id: LEAGUE_A, name: 'Valley', tier: 'free' }] }],
    ['managed', { team: { tier: 'pro' }, leagues: [{ id: LEAGUE_A, name: 'Valley', tier: 'free' }] }],
    ['trial', { team: { tier: 'pro', status: 'trial' }, leagues: [{ id: LEAGUE_A, name: 'Valley', tier: 'starter' }] }],
    ['held_back', { team: { tier: 'free' }, leagues: [{ id: LEAGUE_A, name: 'Valley', tier: 'pro' }] }],
  ])('should say whose plan other than its own gives a %s team Player Pro', async (kind, scenario) => {
    const own = { owner_type: 'team', owner_name: 'Hawks', by_tier: false, by_addon: true };
    const league = { owner_type: 'league', owner_name: 'Valley', by_tier: false, by_addon: true };
    const data = await loadTeam({ ...scenario, coveringPlayerPro: [own, league] });
    expect(data.state.kind).toBe(kind);
    expect(data.playerProfilesFrom).toBe('Valley');
    // The team's own plan still says what it includes itself.
    expect(data.current.playerProfiles).toBe(false);
    expect((await loadTeam({ ...scenario, coveringPlayerPro: [own] })).playerProfilesFrom).toBeUndefined();
  });

  it('should answer failed when the covering plans read fails', async () => {
    process.env.BILLING_PAGE_ENABLED = 'true';
    const { db } = fakeDb({
      'user_profiles.select': { data: { is_platform_admin: false } },
      'teams.select': { data: { id: TEAM_ID, name: 'Hawks' } },
      'team_members.select': { data: { role: 'head_coach' } },
      'subscriptions.select': { data: [] },
      'league_members.select': { data: [{ league_id: LEAGUE_A, leagues: { name: 'Valley Pro' } }] },
      'rpc.entity_plans': { data: [{ entity_id: LEAGUE_A, tier: 'pro', status: 'active' }] },
      'rpc.entity_feature_covering_plans': { error: { message: 'x' } },
    });
    expect(await loadBilling(db, ACTOR, { type: 'team', id: TEAM_ID })).toMatchObject({ ok: false, code: 'failed' });
  });

  it('should scope every read to the team, to active rows and to the leagues it is in', async () => {
    const { calls } = await loadTeamWithCalls({ leagues: [{ id: LEAGUE_A, name: 'Valley Pro', tier: 'pro' }], players: [{ user_id: 'u1' }] });
    const seat = calls.find((c) => c.table === 'team_members');
    expect(seat?.filters).toEqual({ team_id: TEAM_ID, user_id: ACTOR, is_active: true });
    expect(calls.find((c) => c.table === 'league_members')?.filters).toEqual({ team_id: TEAM_ID, is_active: true });
    expect(calls.filter((c) => c.table === 'rpc.entity_plans').map((c) => c.payload)).toEqual([
      { p_entity_type: 'team', p_entity_ids: [TEAM_ID] },
      { p_entity_type: 'league', p_entity_ids: [LEAGUE_A] },
    ]);
    const records = calls.find((c) => c.table === 'subscriptions');
    expect(records?.filters).toMatchObject({ entity_type: 'team', team_id: [TEAM_ID], status: ['active', 'trial'] });
    expect(calls.find((c) => c.table === 'player_team_memberships')?.filters).toEqual({ team_id: [TEAM_ID], is_active: true });
  });

  it('should read every page of memberships when a team has more than 1000 players', async () => {
    const players = Array.from({ length: 1500 }, (_, i) => ({ user_id: `u${i}` }));
    const { data, calls } = await loadTeamWithCalls({ players });
    expect(data.players).toBe(1500);
    expect(calls.filter((c) => c.table === 'player_team_memberships').map((c) => c.range)).toEqual([[0, 999], [1000, 1999]]);
  });

  it('should carry the prices and the owner', async () => {
    const data = await loadTeam({});
    expect(data.prices).toEqual({
      perTeam: { free: 0, starter: 399, pro: 599, all_star: 799 },
      league: {
        base: { free: 0, starter: 1999, pro: 2999, all_star: 3999 },
        perTeam: { free: 0, starter: 199, pro: 299, all_star: 399 },
      },
      perPlayer: 199,
    });
    expect(data.owner).toEqual({ type: 'team', id: TEAM_ID, name: 'Hawks', slug: null });
    expect(data.readOnly).toBe(false);
  });

  it('should answer failed when a read fails, and not_found when access is refused', async () => {
    process.env.BILLING_PAGE_ENABLED = 'true';
    const broken = fakeDb({
      'user_profiles.select': { data: { is_platform_admin: false } },
      'teams.select': { data: { id: TEAM_ID, name: 'Hawks' } },
      'team_members.select': { data: { role: 'head_coach' } },
      'subscriptions.select': { error: { message: 'x' } },
    });
    expect(await loadBilling(broken.db, ACTOR, { type: 'team', id: TEAM_ID })).toMatchObject({ ok: false, code: 'failed' });
    const stranger = fakeDb({
      'user_profiles.select': { data: { is_platform_admin: false } },
      'teams.select': { data: { id: TEAM_ID, name: 'Hawks' } },
      'team_members.select': { data: null },
    });
    expect(await loadBilling(stranger.db, ACTOR, { type: 'team', id: TEAM_ID })).toMatchObject({ ok: false, code: 'not_found' });
  });

  it('should refuse an input that is not a billing owner', async () => {
    const { db } = teamDb({});
    expect(await loadBilling(db, ACTOR, { type: 'league', id: TEAM_ID })).toMatchObject({ ok: false, code: 'invalid' });
  });
});

describe('loadBilling for an organization', () => {
  afterAll(() => {
    delete process.env.BILLING_PAGE_ENABLED;
  });

  const orgDb = (opts: {
    leagues: string[];
    records?: { [type: string]: PlanRow[] };
    teams?: FakeResult['data'];
    memberships?: unknown[];
  }) =>
    fakeDb({
      'user_profiles.select': { data: { is_platform_admin: false } },
      'organization_staff.select': { data: { organizations: { id: ORG_ID, name: 'Valley', slug: 'valley' } } },
      'leagues.select': { data: opts.leagues.map((id) => ({ id })) },
      'rpc.billable_teams': {
        data: opts.teams ?? [
          { team_id: 't1', team_name: 'Hawks', league_id: LEAGUE_A, league_name: 'North', counted: true, reason: 'own_plan' },
          { team_id: 't2', team_name: 'Owls', league_id: LEAGUE_A, league_name: 'North', counted: false, reason: null },
        ],
      },
      'subscriptions.select': (call: FakeCall) => {
        const type = String(call.filters.entity_type);
        const column = type === 'organization' ? 'organization_id' : 'league_id';
        const id = type === 'organization' ? ORG_ID : LEAGUE_A;
        return { data: (opts.records?.[type] ?? []).map((r) => ({ entity_type: type, [column]: id, status: 'active', ...r })) };
      },
      'player_team_memberships.select': { data: opts.memberships ?? [{ players: { user_id: 'u1', is_active: true, is_guest_only: false } }] },
    });

  const load = async (db: ReturnType<typeof orgDb>) => {
    process.env.BILLING_PAGE_ENABLED = 'true';
    const result = await loadBilling(db.db, ACTOR, { type: 'organization', id: ORG_ID });
    if (!result.ok) throw new Error(result.error);
    return result.data;
  };

  it('should read managed, not covered, for a one-league organization whose league holds the Pro record', async () => {
    const data = await load(orgDb({ leagues: [LEAGUE_A], records: { league: [{ tier: 'pro' }] } }));
    expect(data.state).toEqual({ kind: 'managed' });
    expect(data.current.tier).toBe('pro');
  });

  it('should count an organization record of its own, the higher tier first', async () => {
    const data = await load(
      orgDb({ leagues: [LEAGUE_A], records: { league: [{ tier: 'starter' }], organization: [{ tier: 'pro', includes_player_pro: true }] } }),
    );
    expect(data.current).toEqual({ tier: 'pro', period: 'monthly', playerProfiles: true });
  });

  it('should carry the longest grace days of the records with the player add-on', async () => {
    const graceDays = async (leagues: string[], organization: PlanRow, league: PlanRow) =>
      (await load(orgDb({ leagues, records: { organization: [organization], league: [league] } }))).playerProGraceDays;
    const addOn = (days: number): PlanRow => ({ tier: 'pro', includes_player_pro: true, player_pro_grace_days: days });
    const without: PlanRow = { tier: 'pro', includes_player_pro: false, player_pro_grace_days: 90 };
    expect(await graceDays([LEAGUE_A], addOn(10), addOn(20))).toBe(20);
    expect(await graceDays([LEAGUE_A], addOn(10), without)).toBe(10);
    // With several leagues a league's own record isn't behind the organization's plan.
    expect(await graceDays([LEAGUE_A, LEAGUE_B], addOn(10), addOn(20))).toBe(10);
  });

  it('should ignore a league record when the organization has several leagues', async () => {
    const data = await load(orgDb({ leagues: [LEAGUE_A, LEAGUE_B], records: { league: [{ tier: 'pro' }] } }));
    expect(data.state).toEqual({ kind: 'free' });
  });

  it('should read trial with its end date', async () => {
    const data = await load(
      orgDb({ leagues: [LEAGUE_A, LEAGUE_B], records: { organization: [{ tier: 'starter', status: 'trial', trial_ends_at: '2027-02-01T00:00:00Z' }] } }),
    );
    expect(data.state).toEqual({ kind: 'trial', endsAt: '2027-02-01T00:00:00Z' });
  });

  it('should list the billable teams and count only the counted ones', async () => {
    const data = await load(orgDb({ leagues: [LEAGUE_A] }));
    expect(data.teams.counted).toBe(1);
    expect(data.teams.list).toEqual([
      { id: 't1', name: 'Hawks', leagueId: LEAGUE_A, leagueName: 'North', counted: true, reason: 'own_plan' },
      { id: 't2', name: 'Owls', leagueId: LEAGUE_A, leagueName: 'North', counted: false, reason: null },
    ]);
    expect(data.players).toBe(1);
    expect(data.readOnly).toBe(false);
  });

  it('should read every page of billable teams when the organization has more than 1000', async () => {
    const teams = Array.from({ length: 1200 }, (_, i) => ({
      team_id: `t${i}`,
      team_name: `Team ${i}`,
      league_id: LEAGUE_A,
      league_name: 'North',
      counted: i % 2 === 0,
      reason: i % 2 === 0 ? 'own_plan' : null,
    }));
    const fake = orgDb({ leagues: [LEAGUE_A], teams });
    const data = await load(fake);
    expect(data.teams.list).toHaveLength(1200);
    expect(data.teams.counted).toBe(600);
    const reads = fake.calls.filter((c) => c.table === 'rpc.billable_teams');
    expect(reads.map((c) => c.range)).toEqual([[0, 999], [1000, 1999]]);
    expect(reads.every((c) => (c.payload as { p_organization_id: string }).p_organization_id === ORG_ID)).toBe(true);
  });

  it('should count players only on the counted teams, in active memberships', async () => {
    const fake = orgDb({ leagues: [LEAGUE_A] });
    await load(fake);
    const reads = fake.calls.filter((c) => c.table === 'player_team_memberships');
    expect(reads).toHaveLength(1);
    expect(reads[0].filters).toEqual({ team_id: ['t1'], is_active: true });
    expect(fake.calls.find((c) => c.table === 'leagues')?.filters).toEqual({ organization_id: ORG_ID });
    const records = fake.calls.filter((c) => c.table === 'subscriptions').map((c) => c.filters);
    expect(records).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ entity_type: 'organization', organization_id: [ORG_ID], status: ['active', 'trial'] }),
      ]),
    );
  });

  it('should read every page of memberships for more than 1000 players', async () => {
    const fake = orgDb({ leagues: [LEAGUE_A], memberships: Array.from({ length: 1500 }, (_, i) => ({ players: { user_id: `u${i}`, is_active: true, is_guest_only: false } })) });
    const data = await load(fake);
    expect(data.players).toBe(1500);
    expect(fake.calls.filter((c) => c.table === 'player_team_memberships').map((c) => c.range)).toEqual([[0, 999], [1000, 1999]]);
  });

  it('should refuse an organization admin while the page is closed', async () => {
    const fake = orgDb({ leagues: [LEAGUE_A] });
    delete process.env.BILLING_PAGE_ENABLED;
    expect(await loadBilling(fake.db, ACTOR, { type: 'organization', id: ORG_ID })).toMatchObject({ ok: false, code: 'not_found' });
    expect(fake.calls.some((c) => c.table === 'rpc.billable_teams')).toBe(false);
  });

  it('should answer failed when the billable teams read fails', async () => {
    const db = fakeDb({
      'user_profiles.select': { data: { is_platform_admin: false } },
      'organization_staff.select': { data: { organizations: { id: ORG_ID, name: 'Valley', slug: 'valley' } } },
      'leagues.select': { data: [] },
      'rpc.billable_teams': { error: { message: 'x' } },
    });
    process.env.BILLING_PAGE_ENABLED = 'true';
    expect(await loadBilling(db.db, ACTOR, { type: 'organization', id: ORG_ID })).toMatchObject({ ok: false, code: 'failed' });
  });
});
