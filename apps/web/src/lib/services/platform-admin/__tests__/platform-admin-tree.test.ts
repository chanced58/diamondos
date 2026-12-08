import {
  listIndependentTeams,
  listOrganizationPlayers,
  loadLeagueInOrganization,
  loadLeagueRoster,
  loadOrganizationDetail,
  loadOrganizationTree,
  loadTeamDetail,
} from '../platform-admin-tree';
import { fakeDb, type FakeResult } from '../../__tests__/fake-db';

const ACTOR = 'actor-1';
const ORG = 'org-1';
const LEAGUE = 'league-1';
const TEAM = 'team-1';
const admin: FakeResult = { data: { is_platform_admin: true } };

beforeEach(() => {
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

describe('platform admin loaders', () => {
  it('refuse a non-platform-admin', async () => {
    const { db, calls } = fakeDb({ 'user_profiles.select': { data: { is_platform_admin: false } } });

    const results = await Promise.all([
      loadOrganizationTree(db, ACTOR),
      loadOrganizationDetail(db, ACTOR, ORG),
      loadLeagueInOrganization(db, ACTOR, ORG, LEAGUE),
      loadTeamDetail(db, ACTOR, TEAM, 'independent'),
      loadLeagueRoster(db, ACTOR, ORG, LEAGUE, 'opp-1'),
      listOrganizationPlayers(db, ACTOR, { organizationId: ORG }),
      listIndependentTeams(db, ACTOR),
    ]);

    for (const result of results) expect(result).toMatchObject({ ok: false, code: 'forbidden' });
    expect(calls.every((call) => call.table === 'user_profiles')).toBe(true);
  });

  it('answers failed, logging the ids, when a read fails', async () => {
    const { db } = fakeDb({ 'user_profiles.select': admin, 'leagues.select': { error: { message: 'boom' } } });

    const result = await loadLeagueInOrganization(db, ACTOR, ORG, LEAGUE);

    expect(result).toMatchObject({ ok: false, code: 'failed' });
    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining(`organization=${ORG} league=${LEAGUE} actor=${ACTOR}`),
      expect.anything(),
    );
  });
});

describe('loadLeagueInOrganization', () => {
  it('is not_found for a league in another organization', async () => {
    const { db, calls } = fakeDb({ 'user_profiles.select': admin, 'leagues.select': { data: null } });

    const result = await loadLeagueInOrganization(db, ACTOR, ORG, LEAGUE);

    expect(result).toMatchObject({ ok: false, code: 'not_found' });
    expect(calls.find((call) => call.table === 'leagues')?.filters).toMatchObject({ id: LEAGUE, organization_id: ORG });
  });

  it('lists teams and league rosters with their player counts', async () => {
    const { db } = fakeDb({
      'user_profiles.select': admin,
      'leagues.select': (call) =>
        call.filters.id ? { data: { id: LEAGUE, name: 'North', schedules_games: true } } : { count: 2 },
      'subscriptions.select': (call) =>
        call.filters.organization_id ? { data: { tier: 'pro', status: 'active' } } : { data: null },
      'league_members.select': { data: [{ team_id: TEAM, opponent_team_id: null }, { team_id: null, opponent_team_id: 'opp-1' }] },
      'teams.select': { data: [{ id: TEAM, name: 'Eagles' }] },
      'player_team_memberships.select': { data: [{ team_id: TEAM }, { team_id: TEAM }] },
      'opponent_teams.select': { data: [{ id: 'opp-1', name: 'Aces' }] },
      'opponent_players.select': { data: [{ opponent_team_id: 'opp-1' }] },
    });

    const result = await loadLeagueInOrganization(db, ACTOR, ORG, LEAGUE);

    expect(result).toEqual({
      ok: true,
      data: {
        league: { id: LEAGUE, name: 'North', schedulesGames: true },
        teams: [
          { kind: 'league_roster', id: 'opp-1', name: 'Aces', playerCount: 1 },
          { kind: 'team', id: TEAM, name: 'Eagles', playerCount: 2 },
        ],
        plan: { own: null, organization: { tier: 'pro', status: 'active' }, appliedTier: 'pro', singleLeague: false },
      },
    });
  });

  it("marks a single-league organization's league and keeps its own plan", async () => {
    const { db } = fakeDb({
      'user_profiles.select': admin,
      'leagues.select': (call) =>
        call.filters.id ? { data: { id: LEAGUE, name: 'North', schedules_games: false } } : { count: 1 },
      'subscriptions.select': (call) =>
        call.filters.league_id ? { data: { tier: 'starter', status: 'trial' } } : { data: null },
      'league_members.select': { data: [] },
    });

    const result = await loadLeagueInOrganization(db, ACTOR, ORG, LEAGUE);

    expect(result.ok && result.data.plan).toEqual({
      own: { tier: 'starter', status: 'trial' },
      organization: null,
      appliedTier: 'starter',
      singleLeague: true,
    });
  });
});

describe('loadOrganizationDetail plans', () => {
  function orgDetailDb(options: { organizationPlan: unknown; leagues: Array<{ id: string; name: string }>; leaguePlans: unknown[] }) {
    return fakeDb({
      'user_profiles.select': (call) => (call.filters.id === ACTOR ? admin : { data: [] }),
      'organizations.select': { data: { id: ORG, name: 'Valley', state_code: null, auto_created: false } },
      'leagues.select': {
        data: options.leagues.map((league) => ({ ...league, schedules_games: false, setup_completed_at: null })),
      },
      'organization_staff.select': { data: [] },
      'league_members.select': { data: [] },
      'subscriptions.select': (call) =>
        call.filters.organization_id ? { data: options.organizationPlan } : { data: options.leaguePlans },
    });
  }

  it("gives each league the higher of its own and the organization's plan", async () => {
    const { db } = orgDetailDb({
      organizationPlan: { tier: 'pro', status: 'active' },
      leagues: [{ id: 'league-a', name: 'A' }, { id: 'league-b', name: 'B' }],
      leaguePlans: [{ league_id: 'league-a', tier: 'starter', status: 'active' }],
    });

    const result = await loadOrganizationDetail(db, ACTOR, ORG);

    expect(result.ok && result.data.plan).toEqual({
      organization: { tier: 'pro', status: 'active' },
      singleLeagueId: null,
      needsOrganizationPlan: false,
    });
    expect(result.ok && result.data.leagues.map((league) => [league.id, league.ownPlan, league.appliedTier])).toEqual([
      ['league-a', { tier: 'starter', status: 'active' }, 'pro'],
      ['league-b', null, 'pro'],
    ]);
  });

  it('flags a paid league in an unpaid organization with several leagues', async () => {
    const { db } = orgDetailDb({
      organizationPlan: null,
      leagues: [{ id: 'league-a', name: 'A' }, { id: 'league-b', name: 'B' }],
      leaguePlans: [{ league_id: 'league-a', tier: 'pro', status: 'active' }],
    });

    const result = await loadOrganizationDetail(db, ACTOR, ORG);

    expect(result.ok && result.data.plan.needsOrganizationPlan).toBe(true);
  });

  it("names the only league of a single-league organization", async () => {
    const { db } = orgDetailDb({ organizationPlan: null, leagues: [{ id: 'league-a', name: 'A' }], leaguePlans: [] });

    const result = await loadOrganizationDetail(db, ACTOR, ORG);

    expect(result.ok && result.data.plan.singleLeagueId).toBe('league-a');
  });
});

describe('loadLeagueRoster', () => {
  it('is not_found when the opponent team is not an active member of the league', async () => {
    const { db, calls } = fakeDb({
      'user_profiles.select': admin,
      'leagues.select': { data: { id: LEAGUE, name: 'North', schedules_games: false } },
      'league_members.select': { data: [] },
    });

    const result = await loadLeagueRoster(db, ACTOR, ORG, LEAGUE, 'opp-1');

    expect(result).toMatchObject({ ok: false, code: 'not_found' });
    expect(calls.find((call) => call.table === 'league_members')?.filters).toEqual({
      league_id: LEAGUE,
      opponent_team_id: 'opp-1',
      is_active: true,
    });
    expect(calls.some((call) => call.table === 'opponent_players')).toBe(false);
  });

  it('lists the roster of a member opponent team the league does not own', async () => {
    const { db, calls } = fakeDb({
      'user_profiles.select': admin,
      'leagues.select': { data: { id: LEAGUE, name: 'North', schedules_games: false } },
      'league_members.select': { data: [{ id: 'member-1' }] },
      'opponent_teams.select': { data: { id: 'opp-1', name: 'Aces' } },
      'opponent_players.select': { data: [{ id: 'op-1', first_name: 'Sam', last_name: 'Ace', jersey_number: '7' }] },
    });

    const result = await loadLeagueRoster(db, ACTOR, ORG, LEAGUE, 'opp-1');

    expect(result).toEqual({
      ok: true,
      data: { team: { id: 'opp-1', name: 'Aces' }, roster: [{ id: 'op-1', name: 'Sam Ace', jerseyNumber: '7' }] },
    });
    expect(calls.find((call) => call.table === 'opponent_teams')?.filters).toEqual({ id: 'opp-1' });
    expect(calls.find((call) => call.table === 'leagues')?.filters).toMatchObject({ id: LEAGUE, organization_id: ORG });
  });
});

describe('loadTeamDetail', () => {
  it('is not_found with a league scope when the team is not a member of that league', async () => {
    const { db, calls } = fakeDb({
      'user_profiles.select': admin,
      'leagues.select': { data: { id: LEAGUE, name: 'North', schedules_games: false } },
      'league_members.select': { data: [] },
    });

    const result = await loadTeamDetail(db, ACTOR, TEAM, { organizationId: ORG, leagueId: LEAGUE });

    expect(result).toMatchObject({ ok: false, code: 'not_found' });
    expect(calls.find((call) => call.table === 'league_members')?.filters).toMatchObject({ league_id: LEAGUE, team_id: TEAM, is_active: true });
  });

  it('is not_found as an independent team when the team is in an active league', async () => {
    const { db } = fakeDb({ 'user_profiles.select': admin, 'league_members.select': { data: [{ id: 'm1' }] } });

    expect(await loadTeamDetail(db, ACTOR, TEAM, 'independent')).toMatchObject({ ok: false, code: 'not_found' });
  });

  it('returns the roster with Pro badges and the staff without players and parents', async () => {
    const { db } = fakeDb({
      'user_profiles.select': (call) =>
        call.filters.id === ACTOR
          ? admin
          : { data: [{ id: 'coach-1', first_name: 'Pat', last_name: 'Cole' }] },
      'league_members.select': { data: [] },
      'teams.select': { data: { id: TEAM, name: 'Indies' } },
      'player_team_memberships.select': { data: [{ player_id: 'p1', jersey_number: 7 }, { player_id: 'p2', jersey_number: null }] },
      'team_members.select': {
        data: [
          { user_id: 'coach-1', role: 'head_coach' },
          { user_id: 'kid-1', role: 'player' },
          { user_id: 'mom-1', role: 'parent' },
        ],
      },
      'players.select': {
        data: [
          { id: 'p1', first_name: 'Ann', last_name: 'Lee', user_id: 'u1' },
          { id: 'p2', first_name: 'Bo', last_name: 'Abe', user_id: null },
        ],
      },
      // u1 is Pro through a plan covering their roster, not a subscription of their own.
      'rpc.player_pro_status': {
        data: [{ user_id: 'u1', is_pro: true, source: 'roster', source_name: 'Indies', grace_until: null }],
      },
    });

    const result = await loadTeamDetail(db, ACTOR, TEAM, 'independent');

    expect(result).toEqual({
      ok: true,
      data: {
        team: { id: TEAM, name: 'Indies' },
        roster: [
          { playerId: 'p2', name: 'Bo Abe', jerseyNumber: null, isPro: false },
          { playerId: 'p1', name: 'Ann Lee', jerseyNumber: '7', isPro: true },
        ],
        staff: [{ userId: 'coach-1', name: 'Pat Cole', role: 'head_coach' }],
      },
    });
  });
});

describe('listOrganizationPlayers', () => {
  function organizationDb(registrationCount: number) {
    const pad = (n: number) => String(n).padStart(4, '0');
    const ids = Array.from({ length: registrationCount }, (_, i) => `p${pad(i)}`);
    return fakeDb({
      'user_profiles.select': admin,
      'leagues.select': { data: [{ id: LEAGUE, name: 'North' }] },
      'league_members.select': { data: [] },
      'league_players.select': { data: ids.map((player_id) => ({ player_id, league_id: LEAGUE })) },
      'players.select': (call) => ({
        data: (call.filters.id as string[]).map((id) => ({
          id,
          first_name: 'Pat',
          last_name: `L${id.slice(1)}`,
          user_id: null,
          is_guest_only: false,
        })),
      }),
    });
  }

  it('returns rows 101-200 of the built list for page 2, with the total', async () => {
    const { db } = organizationDb(250);

    const result = await listOrganizationPlayers(db, ACTOR, { organizationId: ORG, page: 2 });

    expect(result.ok && result.data.total).toBe(250);
    expect(result.ok && result.data.page).toBe(2);
    expect(result.ok && result.data.rows).toHaveLength(100);
    expect(result.ok && result.data.rows[0].name).toBe('Pat L0100');
    expect(result.ok && result.data.rows[99].name).toBe('Pat L0199');
  });

  it('shows the last page for a page past the end', async () => {
    const { db } = organizationDb(150);

    const result = await listOrganizationPlayers(db, ACTOR, { organizationId: ORG, page: 9 });

    expect(result.ok && result.data.page).toBe(2);
    expect(result.ok && result.data.rows.map((row) => row.name)[0]).toBe('Pat L0100');
    expect(result.ok && result.data.rows).toHaveLength(50);
  });

  it('shows page 1 with no rows when nothing matches, whatever page was asked for', async () => {
    const { db } = organizationDb(0);

    const result = await listOrganizationPlayers(db, ACTOR, { organizationId: ORG, page: 4 });

    expect(result).toMatchObject({ ok: true, data: { page: 1, total: 0, rows: [] } });
  });

  it('pages league registrations in a unique order', async () => {
    const { db, calls } = organizationDb(3);

    await listOrganizationPlayers(db, ACTOR, { organizationId: ORG });

    const registrationReads = calls.filter((call) => call.table === 'league_players');
    expect(registrationReads.length).toBeGreaterThan(0);
    for (const read of registrationReads) expect(read.orders).toEqual(['league_id', 'player_id']);
  });

  it('filters by status and search', async () => {
    const { db } = organizationDb(12);

    const unassigned = await listOrganizationPlayers(db, ACTOR, { organizationId: ORG, status: 'unassigned', search: ' l0003 ' });
    const assigned = await listOrganizationPlayers(db, ACTOR, { organizationId: ORG, status: 'assigned' });

    expect(unassigned.ok && unassigned.data.rows.map((row) => row.name)).toEqual(['Pat L0003']);
    expect(assigned.ok && assigned.data.total).toBe(0);
  });
});

describe('listIndependentTeams', () => {
  it('leaves out teams in an active league and counts active members', async () => {
    const { db } = fakeDb({
      'user_profiles.select': admin,
      'teams.select': { data: [{ id: 'a', name: 'Alpha', organization: 'Valley HS' }, { id: 'b', name: 'Beta', organization: null }] },
      'league_members.select': { data: [{ team_id: 'a' }] },
      'team_members.select': { data: [{ team_id: 'b' }, { team_id: 'b' }, { team_id: 'a' }] },
    });

    const result = await listIndependentTeams(db, ACTOR);

    expect(result).toEqual({ ok: true, data: [{ id: 'b', name: 'Beta', organization: null, memberCount: 2 }] });
  });
});

describe('loadOrganizationTree and loadOrganizationDetail', () => {
  it('counts leagues, teams and players per organization', async () => {
    const { db } = fakeDb({
      'user_profiles.select': admin,
      'organizations.select': { data: [{ id: ORG, name: 'Valley', slug: 'valley', auto_created: false }, { id: 'org-2', name: 'Solo', slug: 'solo', auto_created: true }] },
      'leagues.select': { data: [{ id: LEAGUE, name: 'North', organization_id: ORG }, { id: 'league-2', name: 'Solo', organization_id: 'org-2' }] },
      'league_members.select': { data: [{ league_id: LEAGUE, team_id: TEAM, opponent_team_id: null }, { league_id: LEAGUE, team_id: null, opponent_team_id: 'opp-1' }] },
      'teams.select': { data: [{ id: TEAM, name: 'Eagles' }] },
      'player_team_memberships.select': { data: [{ player_id: 'p1', team_id: TEAM, jersey_number: 3 }] },
      'league_players.select': { data: [{ player_id: 'p2', league_id: LEAGUE }, { player_id: 'p9', league_id: 'league-2' }] },
      'players.select': (call) => ({
        data: (call.filters.id as string[]).map((id) => ({ id, first_name: 'A', last_name: id, user_id: null, is_guest_only: id === 'p9' })),
      }),
    });

    const result = await loadOrganizationTree(db, ACTOR);

    expect(result).toEqual({
      ok: true,
      data: [
        { id: ORG, name: 'Valley', slug: 'valley', autoCreated: false, leagueCount: 1, teamCount: 2, playerCount: 2 },
        { id: 'org-2', name: 'Solo', slug: 'solo', autoCreated: true, leagueCount: 1, teamCount: 0, playerCount: 0 },
      ],
    });
  });

  it('is not_found for a missing organization', async () => {
    const { db } = fakeDb({ 'user_profiles.select': admin, 'organizations.select': { data: null } });

    expect(await loadOrganizationDetail(db, ACTOR, ORG)).toMatchObject({ ok: false, code: 'not_found' });
  });
});
