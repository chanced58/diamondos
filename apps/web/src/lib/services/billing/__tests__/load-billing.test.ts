import { fakeDb, type FakeCall, type FakeResult } from '../../__tests__/fake-db';
import { loadBilling } from '../load-billing';

const TEAM_ID = '44444444-4444-4444-8444-444444444444';
const ORG_ID = '11111111-1111-4111-8111-111111111111';
const LEAGUE_A = '55555555-5555-4555-8555-555555555555';
const LEAGUE_B = '66666666-6666-4666-8666-666666666666';
const ACTOR = 'actor-1';

type PlanRow = { tier: string; status?: string; trial_ends_at?: string | null; includes_player_pro?: boolean };

interface Scenario {
  team?: PlanRow;
  leagues?: Array<{ id: string; name: string; tier: string }>;
  players?: Array<{ user_id: string | null; is_active?: boolean; is_guest_only?: boolean }>;
}

function teamDb(scenario: Scenario) {
  const leagues = scenario.leagues ?? [];
  return fakeDb({
    'user_profiles.select': { data: { is_platform_admin: false } },
    'teams.select': { data: { id: TEAM_ID, name: 'Hawks' } },
    'team_members.select': { data: { role: 'head_coach' } },
    'subscriptions.select': (call: FakeCall) =>
      call.filters.entity_type === 'team' && scenario.team
        ? { data: [{ entity_type: 'team', team_id: TEAM_ID, status: 'active', ...scenario.team }] }
        : { data: [] },
    'league_members.select': { data: leagues.map((l) => ({ league_id: l.id, leagues: { name: l.name } })) },
    'rpc.entity_plans': { data: leagues.map((l) => ({ entity_id: l.id, tier: l.tier, status: 'active' })) },
    'player_team_memberships.select': {
      data: (scenario.players ?? []).map((p) => ({ players: { is_active: true, is_guest_only: false, ...p } })),
    },
  });
}

async function loadTeam(scenario: Scenario) {
  process.env.BILLING_PAGE_ENABLED = 'true';
  const result = await loadBilling(teamDb(scenario).db, ACTOR, { type: 'team', id: TEAM_ID });
  if (!result.ok) throw new Error(result.error);
  return result.data;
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
    expect(data.state).toEqual({ kind: 'managed' });
  });

  it('should keep its own Pro plan when the league is lower', async () => {
    const data = await loadTeam({ team: { tier: 'pro' }, leagues: [{ id: LEAGUE_A, name: 'Valley Starter', tier: 'starter' }] });
    expect(data.state).toEqual({ kind: 'managed' });
  });

  it('should read free for its own Free record in leagues that are all Free', async () => {
    const data = await loadTeam({ team: { tier: 'free' }, leagues: [{ id: LEAGUE_A, name: 'Valley', tier: 'free' }] });
    expect(data.state).toEqual({ kind: 'free' });
  });

  it('should read enterprise as Pro', async () => {
    const data = await loadTeam({ team: { tier: 'enterprise' } });
    expect(data.current.tier).toBe('pro');
    const covered = await loadTeam({ leagues: [{ id: LEAGUE_A, name: 'Valley', tier: 'enterprise' }] });
    expect(covered.state).toEqual({ kind: 'covered', by: 'Valley', tier: 'pro' });
  });

  it('should read free for a past due record, which does not count', async () => {
    const { db, calls } = teamDb({});
    process.env.BILLING_PAGE_ENABLED = 'true';
    const result = await loadBilling(db, ACTOR, { type: 'team', id: TEAM_ID });
    expect(result).toMatchObject({ ok: true, data: { state: { kind: 'free' } } });
    const recordRead = calls.find((c) => c.table === 'subscriptions');
    expect(recordRead?.filters.status).toEqual(['active', 'trial']);
  });

  it('should follow includes_player_pro for the player profiles of the current plan', async () => {
    expect((await loadTeam({ team: { tier: 'pro', includes_player_pro: true } })).current.playerProfiles).toBe(true);
    expect((await loadTeam({ team: { tier: 'pro', includes_player_pro: false } })).current.playerProfiles).toBe(false);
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

  it('should carry the prices and the owner', async () => {
    const data = await loadTeam({});
    expect(data.prices).toEqual({ perTeam: { free: 0, starter: 599, pro: 799 }, perPlayer: 199 });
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
      'player_team_memberships.select': { data: [{ players: { user_id: 'u1', is_active: true, is_guest_only: false } }] },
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
      { id: 't1', name: 'Hawks', leagueName: 'North', counted: true, reason: 'own_plan' },
      { id: 't2', name: 'Owls', leagueName: 'North', counted: false, reason: null },
    ]);
    expect(data.players).toBe(1);
    expect(data.readOnly).toBe(false);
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
