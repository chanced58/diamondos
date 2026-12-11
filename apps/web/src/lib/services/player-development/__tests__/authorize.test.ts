import { Feature } from '@baseball/shared';
import {
  canActForPlayerLogin,
  developmentPlanRefusal,
  loadDevelopmentAccess,
  loginsWithPersonalGoals,
  personalGoalsPlanRefusal,
} from '../authorize';
import { fakeDb, type FakeCall, type FakeResult } from '../../__tests__/fake-db';

const mockGetPlayerAccess = jest.fn();
jest.mock('@/lib/roster-access', () => ({
  ...jest.requireActual('@/lib/roster-access'),
  getPlayerAccess: (...args: unknown[]) => mockGetPlayerAccess(...args),
}));
const mockLoadFeatures = jest.fn();
jest.mock('@/lib/features/effective-features', () => ({
  loadFeatures: (...args: unknown[]) => mockLoadFeatures(...args),
  loadTeamFeatures: async (_db: unknown, teamId: string) => (await mockLoadFeatures(_db, 'team', [teamId])).get(teamId) ?? new Set(),
}));
/** The teams in `withDevelopment` have goals and notes; every other team asked about has nothing. */
function teamsWithDevelopment(...withDevelopment: string[]) {
  mockLoadFeatures.mockImplementation(async (_db: unknown, _type: string, ids: string[]) =>
    new Map(ids.map((id) => [id, new Set(withDevelopment.includes(id) ? [Feature.PLAYER_DEVELOPMENT] : [])])),
  );
}

const TEAM = '11111111-1111-4111-8111-111111111111';
const PLAYER = '22222222-2222-4222-8222-222222222222';
const CHILD_B = '44444444-4444-4444-8444-444444444444';
const ACTOR = '33333333-3333-4333-8333-333333333333';
const PLAYER_LOGIN = '55555555-5555-4555-8555-555555555555';

const access = (role: string | null, canView = true, canManage = false) => ({ canView, canManage, role });

type Results = Record<string, FakeResult | FakeResult[] | ((call: FakeCall) => FakeResult)>;

/** An active player row with its membership; override pieces per test. */
function setup(overrides: Results = {}) {
  return fakeDb({
    'players.select': { data: { user_id: PLAYER_LOGIN, team_id: TEAM, is_active: true } },
    'player_team_memberships.select': { data: { id: 'm1' } },
    'parent_player_links.select': { data: null },
    'player_personal_goal_hidden_teams.select': { data: null },
    'user_profiles.select': { data: { first_name: 'Pat', last_name: 'Kim' } },
    ...overrides,
  });
}

const load = (db: ReturnType<typeof setup>['db'], playerId = PLAYER) => loadDevelopmentAccess(db, TEAM, playerId, ACTOR);

beforeEach(() => {
  mockGetPlayerAccess.mockReset();
  mockLoadFeatures.mockReset();
});

describe('loadDevelopmentAccess', () => {
  it('gives a head coach isCoach and canDeleteAnyNote, with the actor name', async () => {
    mockGetPlayerAccess.mockResolvedValue(access('head_coach', true, true));
    const result = await load(setup().db);
    expect(result).toMatchObject({ canView: true, isCoach: true, canDeleteAnyNote: true, actorName: 'Pat Kim' });
  });

  it('gives an athletic director canDeleteAnyNote', async () => {
    mockGetPlayerAccess.mockResolvedValue(access('athletic_director', true, true));
    expect((await load(setup().db)).canDeleteAnyNote).toBe(true);
  });

  it('gives an assistant coach isCoach without canDeleteAnyNote', async () => {
    mockGetPlayerAccess.mockResolvedValue(access('assistant_coach', true, true));
    expect(await load(setup().db)).toMatchObject({ isCoach: true, canDeleteAnyNote: false });
  });

  it('lets a platform admin with no team role view but never counts as a coach', async () => {
    mockGetPlayerAccess.mockResolvedValue(access(null, true, true));
    expect(await load(setup().db)).toMatchObject({ canView: true, isCoach: false, canDeleteAnyNote: false });
  });

  it.each(['scorekeeper', 'staff'])('lets %s view without being a coach', async (role) => {
    mockGetPlayerAccess.mockResolvedValue(access(role));
    expect(await load(setup().db)).toMatchObject({ canView: true, isCoach: false, isPlayer: false, isParent: false });
  });

  it('lets a league admin (manage, no team role) view without being a coach', async () => {
    mockGetPlayerAccess.mockResolvedValue(access(null, true, true));
    expect(await load(setup().db)).toMatchObject({ canView: true, isCoach: false });
  });

  it('keeps coaches viewing a deactivated player', async () => {
    mockGetPlayerAccess.mockResolvedValue(access('head_coach', true, true));
    const { db } = setup({ 'players.select': { data: { user_id: PLAYER_LOGIN, team_id: TEAM, is_active: false } } });
    expect(await load(db)).toMatchObject({ canView: true, isCoach: true, playerUserId: null, rosterActive: false });
  });

  it('reports rosterActive on an active row', async () => {
    mockGetPlayerAccess.mockResolvedValue(access('head_coach', true, true));
    expect((await load(setup().db)).rosterActive).toBe(true);
  });

  it('reports rosterActive false for an active player row with no active membership', async () => {
    mockGetPlayerAccess.mockResolvedValue(access('head_coach', true, true));
    const { db } = setup({ 'player_team_memberships.select': { data: null } });
    expect(await load(db)).toMatchObject({ rosterActive: false, playerUserId: null });
  });

  it('gives the player on an active row isPlayer', async () => {
    mockGetPlayerAccess.mockResolvedValue(access('player'));
    const { db } = setup({ 'players.select': { data: { user_id: ACTOR, team_id: TEAM, is_active: true } } });
    expect(await load(db)).toMatchObject({ canView: true, isPlayer: true, isCoach: false, playerUserId: ACTOR });
  });

  it('takes everything from a player whose row is inactive', async () => {
    mockGetPlayerAccess.mockResolvedValue(access('player'));
    const { db } = setup({ 'players.select': { data: { user_id: ACTOR, team_id: TEAM, is_active: false } } });
    expect(await load(db)).toMatchObject({ canView: false, isPlayer: false });
  });

  it('takes everything from a player with no active membership row', async () => {
    mockGetPlayerAccess.mockResolvedValue(access('player'));
    const { db } = setup({
      'players.select': { data: { user_id: ACTOR, team_id: TEAM, is_active: true } },
      'player_team_memberships.select': { data: null },
    });
    expect(await load(db)).toMatchObject({ canView: false, isPlayer: false });
  });

  it('gives a linked parent isParent', async () => {
    mockGetPlayerAccess.mockResolvedValue(access('parent'));
    const { db } = setup({ 'parent_player_links.select': { data: { player_id: PLAYER } } });
    expect(await load(db)).toMatchObject({ canView: true, isParent: true, isPlayer: false, isCoach: false });
  });

  it('refuses a parent with a link but no active team_members row', async () => {
    mockGetPlayerAccess.mockResolvedValue(access(null, false));
    const { db } = setup({ 'parent_player_links.select': { data: { player_id: PLAYER } } });
    expect(await load(db)).toMatchObject({ canView: false, isParent: false });
  });

  it('refuses a parent whose child row is inactive', async () => {
    mockGetPlayerAccess.mockResolvedValue(access('parent'));
    const { db } = setup({
      'players.select': { data: { user_id: PLAYER_LOGIN, team_id: TEAM, is_active: false } },
      'parent_player_links.select': { data: { player_id: PLAYER } },
    });
    expect(await load(db)).toMatchObject({ canView: false, isParent: false });
  });

  it('opens child A but not child B for a parent linked to B only on another team', async () => {
    mockGetPlayerAccess.mockImplementation(async (_db, _team, playerId: string) => access('parent', playerId === PLAYER));
    const { db } = setup({
      'parent_player_links.select': (call) => ({ data: call.filters.player_id === PLAYER ? { player_id: PLAYER } : null }),
      // Child B's row sits on the other team, so the team-scoped player lookup finds nothing.
      'players.select': (call) => ({
        data: call.filters.id === PLAYER ? { user_id: PLAYER_LOGIN, team_id: TEAM, is_active: true } : null,
      }),
    });
    expect(await load(db, PLAYER)).toMatchObject({ canView: true, isParent: true });
    expect(await load(db, CHILD_B)).toMatchObject({ canView: false, isParent: false });
  });

  it('refuses a parent link that getPlayerAccess opened but the link lookup does not confirm', async () => {
    mockGetPlayerAccess.mockResolvedValue(access('parent'));
    expect(await load(setup().db)).toMatchObject({ canView: false, isParent: false });
  });

  it('scopes every roster lookup to the team', async () => {
    mockGetPlayerAccess.mockResolvedValue(access('parent'));
    const { db, calls } = setup({ 'parent_player_links.select': { data: { player_id: PLAYER } } });
    await load(db);
    const scoped = (table: string) => calls.find((c) => c.table === table)!.filters;
    expect(scoped('players')).toMatchObject({ id: PLAYER, team_id: TEAM });
    expect(scoped('player_team_memberships')).toMatchObject({ player_id: PLAYER, team_id: TEAM, is_active: true });
  });

  it('reports personalGoalsHidden when the hidden-teams row exists', async () => {
    mockGetPlayerAccess.mockResolvedValue(access('head_coach', true, true));
    const hidden = setup({ 'player_personal_goal_hidden_teams.select': { data: { team_id: TEAM } } });
    expect(await load(hidden.db)).toMatchObject({ personalGoalsHidden: true, playerUserId: PLAYER_LOGIN });
    expect(hidden.calls.find((c) => c.table === 'player_personal_goal_hidden_teams')!.filters).toEqual({
      user_id: PLAYER_LOGIN,
      team_id: TEAM,
    });
    expect((await load(setup().db)).personalGoalsHidden).toBe(false);
  });

  it('falls back to "Team member" with no profile name', async () => {
    mockGetPlayerAccess.mockResolvedValue(access('head_coach', true, true));
    const { db } = setup({ 'user_profiles.select': { data: null } });
    expect((await load(db)).actorName).toBe('Team member');
  });

  it('gives a coach nothing for a player whose row is on another team', async () => {
    mockGetPlayerAccess.mockResolvedValue(access('head_coach', true, true));
    const { db } = setup({ 'players.select': { data: null } });
    expect(await load(db)).toEqual({
      canView: false,
      isCoach: false,
      isPlayer: false,
      isParent: false,
      canDeleteAnyNote: false,
      playerUserId: null,
      rosterActive: false,
      personalGoalsHidden: false,
      actorName: 'Pat Kim',
    });
  });

  it('is not the player when the actor has no team access, even on an active row', async () => {
    mockGetPlayerAccess.mockResolvedValue(access(null, false));
    const { db } = setup({ 'players.select': { data: { user_id: ACTOR, team_id: TEAM, is_active: true } } });
    expect(await load(db)).toMatchObject({ canView: false, isPlayer: false, isParent: false });
  });

  it('throws on a lookup error instead of granting access', async () => {
    mockGetPlayerAccess.mockResolvedValue(access('head_coach', true, true));
    const { db } = setup({ 'players.select': { error: { message: 'boom' } } });
    await expect(load(db)).rejects.toThrow('player lookup failed');
  });
});

describe('canActForPlayerLogin', () => {
  const link = (teamId: string) => ({ data: [{ player_id: PLAYER, players: { team_id: teamId, user_id: PLAYER_LOGIN, is_active: true } }] });

  it('allows the login itself as the player', async () => {
    const { db, calls } = fakeDb();
    expect(await canActForPlayerLogin(db, PLAYER_LOGIN, PLAYER_LOGIN)).toEqual({ allowed: true, isPlayer: true });
    expect(calls).toHaveLength(0);
  });

  it('allows a linked parent still on the team', async () => {
    const { db, calls } = fakeDb({ 'parent_player_links.select': link(TEAM), 'player_team_memberships.select': { data: [{ player_id: PLAYER, team_id: TEAM }] }, 'team_members.select': { data: [{ team_id: TEAM }] } });
    expect(await canActForPlayerLogin(db, ACTOR, PLAYER_LOGIN)).toEqual({ allowed: true, isPlayer: false });
    expect(calls.find((c) => c.table === 'team_members')!.filters).toMatchObject({ user_id: ACTOR, is_active: true, team_id: [TEAM] });
  });

  it('refuses a removed parent (no active membership)', async () => {
    const { db } = fakeDb({ 'parent_player_links.select': link(TEAM), 'player_team_memberships.select': { data: [{ player_id: PLAYER, team_id: TEAM }] }, 'team_members.select': { data: [] } });
    expect(await canActForPlayerLogin(db, ACTOR, PLAYER_LOGIN)).toEqual({ allowed: false, isPlayer: false });
  });

  it('refuses a link that only reaches an inactive row', async () => {
    const { db, calls } = fakeDb({ 'parent_player_links.select': { data: [] } });
    expect(await canActForPlayerLogin(db, ACTOR, PLAYER_LOGIN)).toEqual({ allowed: false, isPlayer: false });
    expect(calls.find((c) => c.table === 'parent_player_links')!.filters).toMatchObject({ 'players.is_active': true });
    expect(calls.some((c) => c.table === 'team_members')).toBe(false);
  });

  it('refuses a parent whose linked row is active but whose team membership ended', async () => {
    const { db, calls } = fakeDb({
      'parent_player_links.select': link(TEAM),
      'player_team_memberships.select': { data: [] },
      'team_members.select': { data: [{ team_id: TEAM }] },
    });
    expect(await canActForPlayerLogin(db, ACTOR, PLAYER_LOGIN)).toEqual({ allowed: false, isPlayer: false });
    expect(calls.find((c) => c.table === 'player_team_memberships')!.filters).toMatchObject({ is_active: true });
  });

  it('refuses a stranger', async () => {
    const { db } = fakeDb({ 'parent_player_links.select': { data: [] } });
    expect((await canActForPlayerLogin(db, ACTOR, PLAYER_LOGIN)).allowed).toBe(false);
  });
});

describe('developmentPlanRefusal', () => {
  it('passes a team whose plan has goals and notes and refuses one without', async () => {
    const { db } = fakeDb({});
    teamsWithDevelopment(TEAM);
    expect(await developmentPlanRefusal(db, TEAM)).toBeNull();
    teamsWithDevelopment();
    expect(await developmentPlanRefusal(db, TEAM)).toEqual({
      ok: false,
      code: 'forbidden',
      error: "This team's plan doesn't include Goals & notes.",
    });
  });
});

describe('personalGoalsPlanRefusal', () => {
  const OTHER_TEAM = '66666666-6666-4666-8666-666666666666';
  const refusal = { ok: false, code: 'forbidden', error: "Goals & notes aren't on any of this player's team plans." };
  const login = (memberships: Array<{ team_id: string }>) =>
    fakeDb({
      'players.select': { data: [{ id: PLAYER, user_id: PLAYER_LOGIN }] },
      'player_team_memberships.select': { data: memberships.map((m) => ({ player_id: PLAYER, ...m })) },
    });

  it('passes when one of the login’s active teams has goals and notes', async () => {
    teamsWithDevelopment(OTHER_TEAM);
    const { db, calls } = login([{ team_id: TEAM }, { team_id: OTHER_TEAM }]);
    expect(await personalGoalsPlanRefusal(db, PLAYER_LOGIN)).toBeNull();
    expect(calls.find((c) => c.table === 'players')?.filters).toEqual({ user_id: [PLAYER_LOGIN], is_active: true });
    expect(calls.find((c) => c.table === 'player_team_memberships')?.filters).toEqual({ player_id: [PLAYER], is_active: true });
    expect(mockLoadFeatures).toHaveBeenCalledWith(db, 'team', [TEAM, OTHER_TEAM]);
  });

  it('refuses when none of the login’s teams has it', async () => {
    teamsWithDevelopment();
    const { db } = login([{ team_id: TEAM }]);
    expect(await personalGoalsPlanRefusal(db, PLAYER_LOGIN)).toEqual(refusal);
  });

  it('refuses a login on no active roster without reading plans', async () => {
    teamsWithDevelopment(TEAM);
    const { db } = login([]);
    expect(await personalGoalsPlanRefusal(db, PLAYER_LOGIN)).toEqual(refusal);
    expect(mockLoadFeatures).not.toHaveBeenCalled();
  });
});

describe('loginsWithPersonalGoals', () => {
  const OTHER_TEAM = '66666666-6666-4666-8666-666666666666';
  const OTHER_LOGIN = '77777777-7777-4777-8777-777777777777';
  const OTHER_PLAYER = '88888888-8888-4888-8888-888888888888';

  it('keeps only the logins with goals and notes on one of their own teams, in one batch of reads', async () => {
    teamsWithDevelopment(OTHER_TEAM);
    const { db, calls } = fakeDb({
      'players.select': {
        data: [
          { id: PLAYER, user_id: PLAYER_LOGIN },
          { id: OTHER_PLAYER, user_id: OTHER_LOGIN },
        ],
      },
      'player_team_memberships.select': {
        data: [
          { player_id: PLAYER, team_id: TEAM },
          { player_id: PLAYER, team_id: OTHER_TEAM },
          { player_id: OTHER_PLAYER, team_id: TEAM },
        ],
      },
    });
    expect(await loginsWithPersonalGoals(db, [PLAYER_LOGIN, OTHER_LOGIN, PLAYER_LOGIN])).toEqual(new Set([PLAYER_LOGIN]));
    expect(calls.filter((c) => c.table === 'players')).toHaveLength(1);
    expect(calls.find((c) => c.table === 'players')?.filters).toEqual({ user_id: [PLAYER_LOGIN, OTHER_LOGIN], is_active: true });
    expect(mockLoadFeatures).toHaveBeenCalledTimes(1);
  });

  it('reads nothing for no logins', async () => {
    const { db, calls } = fakeDb({});
    expect(await loginsWithPersonalGoals(db, [])).toEqual(new Set());
    expect(calls).toHaveLength(0);
  });
});
