import { buildLineupsByGameId } from '../lineups';
import { fakeDb } from '@/lib/services/__tests__/fake-db';

const GAMES = [{ id: 'g1', location_type: 'home', neutral_home_team: null }];

describe('buildLineupsByGameId', () => {
  const failing = { 'game_lineups.select': { data: null, error: { message: 'timeout' } } };

  beforeEach(() => jest.spyOn(console, 'error').mockImplementation(() => {}));
  afterEach(() => jest.restoreAllMocks());

  it('should fall back to no lineups on a failed read by default', async () => {
    const { db } = fakeDb(failing);
    expect((await buildLineupsByGameId(db, GAMES)).size).toBe(0);
  });

  it('should throw on a failed read when strict', async () => {
    const { db } = fakeDb(failing);
    await expect(buildLineupsByGameId(db, GAMES, { strict: true })).rejects.toThrow('game_lineups query failed: timeout');
  });

  it('should read every page of lineups past the server row cap', async () => {
    const rows = Array.from({ length: 25 }, (_, i) => ({
      game_id: 'g1', player_id: `p${i}`, batting_order: i + 1, is_guest: false, count_toward_stats: true,
    }));
    const { db, calls } = fakeDb({ 'game_lineups.select': { data: rows } }, { rowCap: 10 });

    const lineups = await buildLineupsByGameId(db, GAMES);

    expect(lineups.get('g1')?.ourLineup).toHaveLength(25);
    expect(calls.filter((c) => c.table === 'game_lineups').length).toBeGreaterThan(3);
  });

  it('should split a long game list into id chunks', async () => {
    const games = Array.from({ length: 450 }, (_, i) => ({ id: `g${i}`, location_type: 'home', neutral_home_team: null }));
    const { db, calls } = fakeDb({ 'game_lineups.select': { data: [] } });

    await buildLineupsByGameId(db, games);

    const chunkSizes = calls.filter((c) => c.table === 'game_lineups').map((c) => (c.filters.game_id as string[]).length);
    expect(chunkSizes.sort((a, b) => b - a)).toEqual([200, 200, 50]);
  });
});
