import { fakeDb } from '@/lib/services/__tests__/fake-db';
import { loadGoalsChoices } from '../goals-choices';

jest.mock('server-only', () => ({}));
const mockSeesEveryPlayer = jest.fn();
jest.mock('@/lib/roster-access', () => ({
  getRosterAccess: async () => ({ canView: true, canManage: false, role: 'parent' }),
  seesEveryPlayer: () => mockSeesEveryPlayer(),
}));
const mockListDevelopmentPlayers = jest.fn();
jest.mock('@/lib/services/player-development/development-players', () => ({
  listDevelopmentPlayers: (...args: unknown[]) => mockListDevelopmentPlayers(...args),
}));

const TEAM = 'team-1';
const OTHER_TEAM = 'team-2';

function developmentPlayer(playerId: string, firstName: string, teamId = TEAM) {
  return { playerId, firstName, lastName: 'Morales', teamId, teamName: 'Hawks', relation: 'child' };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockSeesEveryPlayer.mockReturnValue(false);
});

describe('loadGoalsChoices', () => {
  it('should give a parent of two children each child\'s jersey and position on this team', async () => {
    mockListDevelopmentPlayers.mockResolvedValue({
      ok: true,
      data: {
        players: [
          developmentPlayer('p1', 'Jake'),
          developmentPlayer('p2', 'Luis'),
          developmentPlayer('p3', 'Ana', OTHER_TEAM),
        ],
      },
    });
    const { db, calls } = fakeDb({
      'players.select': {
        data: [
          { id: 'p1', jersey_number: 12, primary_position: 'shortstop' },
          { id: 'p2', jersey_number: null, primary_position: 'pitcher' },
        ],
      },
    });

    const result = await loadGoalsChoices(db, 'parent-1', TEAM);

    expect(result).toEqual({
      seesEveryPlayer: false,
      choices: [
        { playerId: 'p1', firstName: 'Jake', lastName: 'Morales', jerseyNumber: '12', position: 'shortstop' },
        { playerId: 'p2', firstName: 'Luis', lastName: 'Morales', jerseyNumber: null, position: 'pitcher' },
      ],
    });
    const playerReads = calls.filter((call) => call.table === 'players');
    expect(playerReads).toHaveLength(1);
    expect(playerReads[0].filters).toEqual({ team_id: TEAM, id: ['p1', 'p2'] });
  });

  it('should read no players when the viewer has nobody on this team', async () => {
    mockListDevelopmentPlayers.mockResolvedValue({
      ok: true,
      data: { players: [developmentPlayer('p3', 'Ana', OTHER_TEAM)] },
    });
    const { db, calls } = fakeDb();

    expect(await loadGoalsChoices(db, 'parent-1', TEAM)).toEqual({ choices: [], seesEveryPlayer: false });
    expect(calls.filter((call) => call.table === 'players')).toHaveLength(0);
  });

  it('should fail the load when the players read fails', async () => {
    mockListDevelopmentPlayers.mockResolvedValue({ ok: true, data: { players: [developmentPlayer('p1', 'Jake')] } });
    const { db } = fakeDb({ 'players.select': { error: { message: 'boom' } } });
    jest.spyOn(console, 'error').mockImplementation(() => undefined);

    expect(await loadGoalsChoices(db, 'parent-1', TEAM)).toBeNull();
  });

  it('should list every active player of the team for coaches and staff', async () => {
    mockSeesEveryPlayer.mockReturnValue(true);
    const { db, calls } = fakeDb({
      'players.select': { data: [{ id: 'p1', first_name: 'Jake', last_name: 'Morales', jersey_number: 12, primary_position: 'shortstop' }] },
    });

    expect(await loadGoalsChoices(db, 'coach-1', TEAM)).toEqual({
      seesEveryPlayer: true,
      choices: [{ playerId: 'p1', firstName: 'Jake', lastName: 'Morales', jerseyNumber: '12', position: 'shortstop' }],
    });
    expect(mockListDevelopmentPlayers).not.toHaveBeenCalled();
    expect(calls[0].filters).toEqual({ team_id: TEAM, is_active: true });
  });
});
