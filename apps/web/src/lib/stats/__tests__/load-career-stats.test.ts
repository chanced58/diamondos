import { loadCareerStats } from '../load-career-stats';

const mockDatabase = { getCareerEventsForUser: jest.fn(), getPlayerIdsForUser: jest.fn(), getImportedPlayerStats: jest.fn() };
jest.mock('@baseball/database', () => ({
  getCareerEventsForUser: (...args: unknown[]) => mockDatabase.getCareerEventsForUser(...args),
  getPlayerIdsForUser: (...args: unknown[]) => mockDatabase.getPlayerIdsForUser(...args),
  getImportedPlayerStats: (...args: unknown[]) => mockDatabase.getImportedPlayerStats(...args),
}));

const DB = {} as never;
const IMPORTED = [{ key: 'p1|2024', playerId: 'p1' }];

beforeEach(() => {
  jest.clearAllMocks();
  mockDatabase.getCareerEventsForUser.mockResolvedValue([]);
  mockDatabase.getImportedPlayerStats.mockResolvedValue(IMPORTED);
});

describe('loadCareerStats', () => {
  it('should return imported seasons when no game was scored', async () => {
    mockDatabase.getPlayerIdsForUser.mockResolvedValue(['p1']);
    expect(await loadCareerStats(DB, 'u1', 'Sam', 'Rivera')).toEqual({ career: null, seasons: [], imported: IMPORTED });
    expect(mockDatabase.getImportedPlayerStats).toHaveBeenCalledWith(DB, null, { playerIds: ['p1'] });
  });

  it('should not read imported rows for a login with no player rows, which would return everyone’s', async () => {
    mockDatabase.getPlayerIdsForUser.mockResolvedValue([]);
    expect(await loadCareerStats(DB, 'u1', 'Sam', 'Rivera')).toEqual({ career: null, seasons: [], imported: [] });
    expect(mockDatabase.getImportedPlayerStats).not.toHaveBeenCalled();
  });
});
