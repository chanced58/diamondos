import { fakeDb, type FakeCall, type FakeResult, type FakeResultFor } from '../../__tests__/fake-db';
import { applyLeaguePlan } from '../use-league-plan';

const TEAM_ID = '44444444-4444-4444-8444-444444444444';
const LEAGUE_ID = '55555555-5555-4555-8555-555555555555';
const RECORD_ID = '77777777-7777-4777-8777-777777777777';
const ACTOR = 'actor-1';

type OwnRecord = { id: string; tier: string; status: string };

interface Scenario {
  /** The team's own open record, as each read of it answers in turn (the last repeats). */
  records?: Array<OwnRecord | null>;
  leagueTier?: string | null;
  role?: string | null;
  platformAdmin?: boolean;
  write?: FakeResult;
  results?: Record<string, FakeResult | FakeResult[] | FakeResultFor>;
}

const free: OwnRecord = { id: RECORD_ID, tier: 'free', status: 'active' };

function teamDb({ records = [free], leagueTier = 'pro', role = 'head_coach', platformAdmin = false, write, results }: Scenario) {
  let reads = 0;
  return fakeDb({
    'user_profiles.select': { data: { is_platform_admin: platformAdmin } },
    'teams.select': { data: { id: TEAM_ID, name: 'Hawks' } },
    'team_members.select': { data: role ? { role } : null },
    'subscriptions.select': (call: FakeCall) => {
      const record = records[Math.min(reads++, records.length - 1)];
      const row = record ? { entity_type: 'team', team_id: TEAM_ID, ...record } : null;
      const counts = row !== null && (call.filters.status as string[]).includes(row.status);
      // loadBilling reads a list for a set of teams, the last check one row for this team.
      const single = !Array.isArray(call.filters.team_id);
      if (single) return { data: counts ? row : null };
      return { data: counts ? [row] : [] };
    },
    'league_members.select': { data: leagueTier ? [{ league_id: LEAGUE_ID, leagues: { name: 'Valley Pro' } }] : [] },
    'rpc.entity_plans': { data: leagueTier ? [{ entity_id: LEAGUE_ID, tier: leagueTier, status: 'active' }] : [] },
    'rpc.entity_feature_covering_plans': { data: [] },
    'player_team_memberships.select': { data: [] },
    'rpc.set_subscription_plan': write ?? { data: RECORD_ID },
    ...results,
  });
}

const writes = (fake: ReturnType<typeof fakeDb>) =>
  fake.calls.filter((c) => c.table === 'rpc.set_subscription_plan' || c.op !== 'select');

describe('applyLeaguePlan', () => {
  beforeEach(() => {
    process.env.BILLING_PAGE_ENABLED = 'true';
  });
  afterAll(() => {
    delete process.env.BILLING_PAGE_ENABLED;
  });

  it.each(['active', 'trial'])('should cancel its own Free record when that is %s and the league gives more', async (status) => {
    const fake = teamDb({ records: [{ ...free, status }] });
    expect(await applyLeaguePlan(fake.db, ACTOR, { teamId: TEAM_ID })).toEqual({ ok: true, data: null });
    expect(writes(fake).map((c) => [c.table, c.payload])).toEqual([
      [
        'rpc.set_subscription_plan',
        {
          p_entity_type: 'team',
          p_entity_id: TEAM_ID,
          p_tier: 'free',
          p_status: 'cancelled',
          p_subscription_id: RECORD_ID,
        },
      ],
    ]);
    const check = fake.calls.filter((c) => c.table === 'subscriptions').at(-1);
    expect(check?.filters).toEqual({ entity_type: 'team', team_id: TEAM_ID, status: ['active', 'trial'] });
  });

  it.each<[string, Scenario]>([
    ['has a paid plan of its own under a better league', { records: [{ ...free, tier: 'starter' }] }],
    ['had a paid plan when its state was read, though it is Free by now', { records: [{ ...free, tier: 'starter' }, free] }],
    ['has the plan its league has', { records: [{ ...free, tier: 'pro' }] }],
    ['has no record, so its league already covers it', { records: [null] }],
    ['has a Free record and no league', { leagueTier: null }],
    ['has a Free record in a Free league', { leagueTier: 'free' }],
  ])('should refuse with no write when the team %s', async (_name, scenario) => {
    const fake = teamDb(scenario);
    expect(await applyLeaguePlan(fake.db, ACTOR, { teamId: TEAM_ID })).toMatchObject({ ok: false, code: 'conflict' });
    expect(writes(fake)).toEqual([]);
  });

  it.each<[string, OwnRecord | null]>([
    ['became paid', { ...free, tier: 'starter' }],
    ['was closed', { ...free, status: 'cancelled' }],
    ['is gone', null],
  ])('should refuse with no write when the record %s after the page state was read', async (_name, now) => {
    const fake = teamDb({ records: [free, now] });
    expect(await applyLeaguePlan(fake.db, ACTOR, { teamId: TEAM_ID })).toMatchObject({ ok: false, code: 'conflict' });
    expect(writes(fake)).toEqual([]);
  });

  it('should refuse a platform admin who only reads the page', async () => {
    const fake = teamDb({ platformAdmin: true, role: null });
    expect(await applyLeaguePlan(fake.db, ACTOR, { teamId: TEAM_ID })).toMatchObject({ ok: false, code: 'forbidden' });
    expect(writes(fake)).toEqual([]);
  });

  it.each(['assistant_coach', 'parent', null])('should answer not_found to a %s', async (role) => {
    const fake = teamDb({ role });
    expect(await applyLeaguePlan(fake.db, ACTOR, { teamId: TEAM_ID })).toMatchObject({ ok: false, code: 'not_found' });
    expect(writes(fake)).toEqual([]);
  });

  it('should answer failed when the write fails, and conflict when it lost to another', async () => {
    const broken = teamDb({ write: { error: { message: 'x' } } });
    expect(await applyLeaguePlan(broken.db, ACTOR, { teamId: TEAM_ID })).toMatchObject({ ok: false, code: 'failed' });
    const raced = teamDb({ write: { error: { code: '40P01' } } });
    expect(await applyLeaguePlan(raced.db, ACTOR, { teamId: TEAM_ID })).toMatchObject({ ok: false, code: 'conflict' });
  });

  it('should answer failed with no write when the last check cannot be read', async () => {
    const fake = teamDb({
      results: {
        'subscriptions.select': [{ data: [{ entity_type: 'team', team_id: TEAM_ID, ...free }] }, { error: { message: 'x' } }],
      },
    });
    expect(await applyLeaguePlan(fake.db, ACTOR, { teamId: TEAM_ID })).toMatchObject({ ok: false, code: 'failed' });
    expect(writes(fake)).toEqual([]);
  });

  it('should refuse an input with no team', async () => {
    const fake = teamDb({});
    expect(await applyLeaguePlan(fake.db, ACTOR, { teamId: 'x' })).toMatchObject({ ok: false, code: 'invalid' });
    expect(fake.calls).toEqual([]);
  });
});
