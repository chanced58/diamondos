import { Feature } from '@baseball/shared';
import { listDevelopmentPlayers } from '../development-players';
import { fakeDb } from '../../__tests__/fake-db';

const mockReportError = jest.fn();
jest.mock('@/lib/errors/report-error', () => ({
  reportError: (...args: unknown[]) => mockReportError(...args),
}));

const mockLoadFeatures = jest.fn();
jest.mock('@/lib/features/effective-features', () => ({
  loadFeatures: (...args: unknown[]) => mockLoadFeatures(...args),
}));
/** Every team asked about has goals and notes, unless listed in `without`. */
function teamsHaveDevelopment(without: string[] = []) {
  mockLoadFeatures.mockImplementation(async (_db: unknown, _type: string, ids: string[]) =>
    new Map(ids.map((id) => [id, new Set(without.includes(id) ? [] : [Feature.PLAYER_DEVELOPMENT])])),
  );
}

const ACTOR = '22222222-2222-4222-8222-222222222222';
const TEAM_A = '44444444-4444-4444-8444-444444444444';
const TEAM_B = '55555555-5555-4555-8555-555555555555';
const P_SELF = '66666666-6666-4666-8666-666666666666';
const P_C1 = '77777777-7777-4777-8777-777777777777';
const P_C2 = '88888888-8888-4888-8888-888888888888';

const player = (id: string, teamId: string, first: string, last: string) => ({
  id,
  team_id: teamId,
  first_name: first,
  last_name: last,
});

beforeEach(() => {
  jest.clearAllMocks();
  teamsHaveDevelopment();
});

describe('listDevelopmentPlayers', () => {
  it('should list both children of a parent on two teams, sorted by team name', async () => {
    const { db } = fakeDb({
      'players.select': (call) =>
        call.filters.user_id === ACTOR
          ? { data: [] }
          : { data: [player(P_C2, TEAM_B, 'Zed', 'Kid'), player(P_C1, TEAM_A, 'Amy', 'Kid')] },
      'parent_player_links.select': { data: [{ player_id: P_C1 }, { player_id: P_C2 }] },
      'player_team_memberships.select': {
        data: [
          { player_id: P_C1, team_id: TEAM_A },
          { player_id: P_C2, team_id: TEAM_B },
        ],
      },
      'team_members.select': { data: [{ team_id: TEAM_A }, { team_id: TEAM_B }] },
      'teams.select': { data: [{ id: TEAM_A, name: 'Varsity' }, { id: TEAM_B, name: 'JV' }] },
    });
    const result = await listDevelopmentPlayers(db, ACTOR);
    expect(result).toEqual({
      ok: true,
      data: {
        players: [
          { teamId: TEAM_B, teamName: 'JV', playerId: P_C2, firstName: 'Zed', lastName: 'Kid', relation: 'child' },
          { teamId: TEAM_A, teamName: 'Varsity', playerId: P_C1, firstName: 'Amy', lastName: 'Kid', relation: 'child' },
        ],
        personalGoalsOnly: [],
      },
    });
  });

  it('should return neither child for a parent removed from both teams', async () => {
    const { db } = fakeDb({
      'players.select': (call) =>
        call.filters.user_id === ACTOR ? { data: [] } : { data: [player(P_C1, TEAM_A, 'Amy', 'Kid'), player(P_C2, TEAM_B, 'Zed', 'Kid')] },
      'parent_player_links.select': { data: [{ player_id: P_C1 }, { player_id: P_C2 }] },
      'player_team_memberships.select': {
        data: [
          { player_id: P_C1, team_id: TEAM_A },
          { player_id: P_C2, team_id: TEAM_B },
        ],
      },
      'team_members.select': { data: [] },
      'teams.select': { data: [] },
    });
    expect(await listDevelopmentPlayers(db, ACTOR)).toEqual({ ok: true, data: { players: [], personalGoalsOnly: [] } });
  });

  it('should list the actor own active row as self and drop one without an active membership', async () => {
    const { db } = fakeDb({
      'players.select': (call) =>
        call.filters.user_id === ACTOR ? { data: [player(P_SELF, TEAM_A, 'Me', 'Self'), player(P_C1, TEAM_B, 'Old', 'Self')] } : { data: [] },
      'parent_player_links.select': { data: [] },
      'player_team_memberships.select': { data: [{ player_id: P_SELF, team_id: TEAM_A }] },
      'team_members.select': { data: [{ team_id: TEAM_A }, { team_id: TEAM_B }] },
      'teams.select': { data: [{ id: TEAM_A, name: 'Varsity' }] },
    });
    const result = await listDevelopmentPlayers(db, ACTOR);
    expect(result).toEqual({
      ok: true,
      data: {
        players: [{ teamId: TEAM_A, teamName: 'Varsity', playerId: P_SELF, firstName: 'Me', lastName: 'Self', relation: 'self' }],
        personalGoalsOnly: [],
      },
    });
  });

  it('should report a database error and answer failed', async () => {
    const { db } = fakeDb({ 'players.select': { error: { message: 'boom' } } });
    const result = await listDevelopmentPlayers(db, ACTOR);
    expect(result).toMatchObject({ ok: false, code: 'failed' });
    expect(mockReportError).toHaveBeenCalledWith('player-development.read', expect.anything(), expect.anything());
  });
});

describe('listDevelopmentPlayers plan filter', () => {
  it('should leave out rows on teams whose plan lacks goals and notes', async () => {
    teamsHaveDevelopment([TEAM_B]);
    const { db } = fakeDb({
      'players.select': (call) =>
        call.filters.user_id === ACTOR
          ? { data: [] }
          : { data: [player(P_C2, TEAM_B, 'Zed', 'Kid'), player(P_C1, TEAM_A, 'Amy', 'Kid')] },
      'parent_player_links.select': { data: [{ player_id: P_C1 }, { player_id: P_C2 }] },
      'player_team_memberships.select': {
        data: [
          { player_id: P_C1, team_id: TEAM_A },
          { player_id: P_C2, team_id: TEAM_B },
        ],
      },
      'team_members.select': { data: [{ team_id: TEAM_A }, { team_id: TEAM_B }] },
      'teams.select': { data: [{ id: TEAM_A, name: 'Varsity' }] },
    });
    const result = await listDevelopmentPlayers(db, ACTOR);
    expect(result).toMatchObject({ ok: true, data: { players: [{ playerId: P_C1, teamId: TEAM_A }] } });
    expect(result.ok && result.data.players).toHaveLength(1);
    expect(mockLoadFeatures).toHaveBeenCalledWith(db, 'team', expect.arrayContaining([TEAM_A, TEAM_B]));
  });
});

describe('listDevelopmentPlayers personal goals only', () => {
  const CHILD_LOGIN = '99999999-9999-4999-8999-999999999999';
  const P_CHILD_ELSEWHERE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const TEAM_PAID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const withLogin = (row: ReturnType<typeof player>, userId: string) => ({ ...row, user_id: userId });

  /**
   * A parent on TEAM_A (Free) linked to the child's row there; the child also plays on TEAM_PAID, where the
   * parent is not a member. `childOnPaidTeam` false drops that second team.
   */
  function parentOnFreeTeam({ childOnPaidTeam = true, parentOnTeam = true } = {}) {
    teamsHaveDevelopment([TEAM_A]);
    return fakeDb({
      'players.select': (call) => {
        if (call.filters.user_id === ACTOR) return { data: [] };
        // The login lookup behind the personal goals plan check, batched by login.
        if (Array.isArray(call.filters.user_id)) {
          return {
            data: [
              { id: P_C1, user_id: CHILD_LOGIN },
              ...(childOnPaidTeam ? [{ id: P_CHILD_ELSEWHERE, user_id: CHILD_LOGIN }] : []),
            ],
          };
        }
        return { data: [withLogin(player(P_C1, TEAM_A, 'Amy', 'Kid'), CHILD_LOGIN)] };
      },
      'parent_player_links.select': { data: [{ player_id: P_C1 }] },
      'player_team_memberships.select': {
        data: [
          { player_id: P_C1, team_id: TEAM_A },
          ...(childOnPaidTeam ? [{ player_id: P_CHILD_ELSEWHERE, team_id: TEAM_PAID }] : []),
        ],
      },
      'team_members.select': { data: parentOnTeam ? [{ team_id: TEAM_A }] : [] },
      'teams.select': { data: [{ id: TEAM_A, name: 'Varsity' }] },
    });
  }

  it('should offer the personal goals of a child entitled through a team the parent does not share', async () => {
    const { db } = parentOnFreeTeam();
    const result = await listDevelopmentPlayers(db, ACTOR);
    expect(result).toEqual({
      ok: true,
      data: {
        players: [],
        personalGoalsOnly: [{ userId: CHILD_LOGIN, firstName: 'Amy', lastName: 'Kid', relation: 'child' }],
      },
    });
  });

  it('should offer nothing when none of the child login teams has goals and notes', async () => {
    const { db } = parentOnFreeTeam({ childOnPaidTeam: false });
    expect(await listDevelopmentPlayers(db, ACTOR)).toEqual({ ok: true, data: { players: [], personalGoalsOnly: [] } });
  });

  it('should offer nothing to a parent no longer on the shared team, as canActForPlayerLogin refuses them', async () => {
    const { db, calls } = parentOnFreeTeam({ parentOnTeam: false });
    expect(await listDevelopmentPlayers(db, ACTOR)).toEqual({ ok: true, data: { players: [], personalGoalsOnly: [] } });
    expect(calls.some((c) => c.table === 'players' && Array.isArray(c.filters.user_id))).toBe(false);
  });

  it('should not repeat a login already listed on an entitled team', async () => {
    teamsHaveDevelopment([TEAM_A]);
    const { db, calls } = fakeDb({
      'players.select': (call) =>
        call.filters.user_id === ACTOR
          ? { data: [] }
          : { data: [withLogin(player(P_C1, TEAM_A, 'Amy', 'Kid'), CHILD_LOGIN), withLogin(player(P_C2, TEAM_B, 'Amy', 'Kid'), CHILD_LOGIN)] },
      'parent_player_links.select': { data: [{ player_id: P_C1 }, { player_id: P_C2 }] },
      'player_team_memberships.select': {
        data: [
          { player_id: P_C1, team_id: TEAM_A },
          { player_id: P_C2, team_id: TEAM_B },
        ],
      },
      'team_members.select': { data: [{ team_id: TEAM_A }, { team_id: TEAM_B }] },
      'teams.select': { data: [{ id: TEAM_B, name: 'JV' }] },
    });
    const result = await listDevelopmentPlayers(db, ACTOR);
    expect(result).toMatchObject({ ok: true, data: { players: [{ playerId: P_C2, teamId: TEAM_B }], personalGoalsOnly: [] } });
    expect(calls.some((c) => c.table === 'players' && Array.isArray(c.filters.user_id))).toBe(false);
  });

  it('should offer the actor own personal goals when their shared row is on a Free team but another team is paid', async () => {
    teamsHaveDevelopment([TEAM_A]);
    const { db } = fakeDb({
      'players.select': (call) =>
        Array.isArray(call.filters.user_id)
          ? { data: [{ id: P_SELF, user_id: ACTOR }, { id: P_C1, user_id: ACTOR }] }
          : call.filters.user_id === ACTOR
            ? { data: [player(P_SELF, TEAM_A, 'Me', 'Self')] }
            : { data: [] },
      'parent_player_links.select': { data: [] },
      'player_team_memberships.select': {
        data: [
          { player_id: P_SELF, team_id: TEAM_A },
          { player_id: P_C1, team_id: TEAM_B },
        ],
      },
      'team_members.select': { data: [{ team_id: TEAM_A }] },
      'teams.select': { data: [] },
    });
    // TEAM_A is Free here (`without`), TEAM_B paid: the personal goals come through TEAM_B.
    const result = await listDevelopmentPlayers(db, ACTOR);
    expect(result).toEqual({
      ok: true,
      data: { players: [], personalGoalsOnly: [{ userId: ACTOR, firstName: 'Me', lastName: 'Self', relation: 'self' }] },
    });
  });

  it('should report a failed plan lookup and answer failed', async () => {
    const { db } = parentOnFreeTeam();
    mockLoadFeatures.mockImplementationOnce(async (_db: unknown, _type: string, ids: string[]) => new Map(ids.map((id) => [id, new Set()])));
    mockLoadFeatures.mockRejectedValueOnce(new Error('features down'));
    const result = await listDevelopmentPlayers(db, ACTOR);
    expect(result).toMatchObject({ ok: false, code: 'failed' });
    expect(mockReportError).toHaveBeenCalledWith(
      'player-development.read',
      expect.anything(),
      expect.objectContaining({ details: { step: 'personal goals plan lookup' } }),
    );
  });
});
