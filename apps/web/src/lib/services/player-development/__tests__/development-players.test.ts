import { listDevelopmentPlayers } from '../development-players';
import { fakeDb } from '../../__tests__/fake-db';

const mockReportError = jest.fn();
jest.mock('@/lib/errors/report-error', () => ({
  reportError: (...args: unknown[]) => mockReportError(...args),
}));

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

beforeEach(() => jest.clearAllMocks());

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
    expect(await listDevelopmentPlayers(db, ACTOR)).toEqual({ ok: true, data: { players: [] } });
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
      data: { players: [{ teamId: TEAM_A, teamName: 'Varsity', playerId: P_SELF, firstName: 'Me', lastName: 'Self', relation: 'self' }] },
    });
  });

  it('should report a database error and answer failed', async () => {
    const { db } = fakeDb({ 'players.select': { error: { message: 'boom' } } });
    const result = await listDevelopmentPlayers(db, ACTOR);
    expect(result).toMatchObject({ ok: false, code: 'failed' });
    expect(mockReportError).toHaveBeenCalledWith('player-development.read', expect.anything(), expect.anything());
  });
});
