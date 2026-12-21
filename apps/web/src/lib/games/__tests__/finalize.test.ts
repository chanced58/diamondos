import { fakeDb } from '@/lib/services/__tests__/fake-db';
import { finalizeGame, refreshAfterGameResult } from '../finalize';

const mockRefreshLeagueGame = jest.fn();
const mockRunReconciliation = jest.fn();
const mockRecomputeSnapshot = jest.fn();
jest.mock('@/lib/league-games/refresh', () => ({
  refreshLeagueGame: (...args: unknown[]) => mockRefreshLeagueGame(...args),
}));
jest.mock('@/lib/dual-scorekeeper/reconcile', () => ({
  runReconciliationForGame: (...args: unknown[]) => mockRunReconciliation(...args),
}));
jest.mock('@/lib/league-snapshot/recompute', () => ({
  recomputeLeagueSnapshot: (...args: unknown[]) => mockRecomputeSnapshot(...args),
}));

const mockReportError = jest.fn();
jest.mock('@/lib/errors/report-error', () => ({
  reportError: (...args: unknown[]) => mockReportError(...args),
}));

const ARGS = {
  gameId: 'game-1',
  userId: 'coach-1',
  clientHomeScore: 0,
  clientAwayScore: 0,
  inning: 7,
  isTopOfInning: false,
  deviceId: 'phone',
};

/** A game whose log already ends, so finalize only reads and completes the row. */
const endedLog = { data: [{ event_type: 'game_start', sequence_number: 1 }, { event_type: 'game_end', sequence_number: 2 }] };

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('finalizeGame', () => {
  it('should leave the row unfinished and answer an error, so the phone retries, when the game cannot be read', async () => {
    const { db, calls } = fakeDb({
      'game_events.select': endedLog,
      'games.select': { error: { message: 'connection reset' } },
    });

    const result = await finalizeGame(db, ARGS);

    expect(result).toEqual({ error: expect.any(String) });
    expect(calls.some((c) => c.table === 'games' && c.op === 'update')).toBe(false);
    expect(calls.some((c) => c.table === 'game_events' && c.op === 'insert')).toBe(false);
    expect(mockRefreshLeagueGame).not.toHaveBeenCalled();
    expect(mockRunReconciliation).not.toHaveBeenCalled();
  });

  it('should read the league game, team and season before completing the row', async () => {
    const { db, calls } = fakeDb({
      'game_events.select': endedLog,
      'games.select': { data: { team_id: 'team-1', season_id: 'season-1', league_game_id: 'lg-1' } },
    });

    await finalizeGame(db, ARGS);

    const gameCalls = calls.filter((c) => c.table === 'games').map((c) => c.op);
    expect(gameCalls).toEqual(['select', 'update']);
  });

  it("should hand a league game's row to the league refresh", async () => {
    const { db } = fakeDb({
      'game_events.select': endedLog,
      'games.select': { data: { team_id: 'team-1', season_id: 'season-1', league_game_id: 'lg-1' } },
    });

    expect(await finalizeGame(db, ARGS)).toEqual({ ok: true });
    expect(mockRefreshLeagueGame).toHaveBeenCalledWith(db, 'lg-1', 'coach-1');
    expect(mockRunReconciliation).not.toHaveBeenCalled();
  });

  it('should recount the pitches once the row is completed', async () => {
    const { db, calls } = fakeDb({
      'game_events.select': endedLog,
      'games.select': { data: { team_id: 'team-1', season_id: null, league_game_id: null } },
    });

    await finalizeGame(db, ARGS);

    const order = calls.map((c) => `${c.table}.${c.op}`);
    expect(order.indexOf('rpc.recount_pitch_counts.select')).toBeGreaterThan(order.indexOf('games.update'));
    expect(calls.find((c) => c.table === 'rpc.recount_pitch_counts')?.payload).toEqual({ p_game_id: 'game-1' });
  });

  it('should still finalize, and report it, when the pitches cannot be recounted', async () => {
    const { db } = fakeDb({
      'game_events.select': endedLog,
      'games.select': { data: { team_id: 'team-1', season_id: 'season-1', league_game_id: 'lg-1' } },
      'rpc.recount_pitch_counts': { error: { message: 'recount down' } },
    });

    expect(await finalizeGame(db, ARGS)).toEqual({ ok: true });
    expect(mockReportError).toHaveBeenCalledWith(
      'finalize.pitch-counts',
      expect.objectContaining({ message: 'recount down' }),
      expect.objectContaining({ gameId: 'game-1' }),
    );
    expect(mockRefreshLeagueGame).toHaveBeenCalled();
  });

  it('should report a failed snapshot rebuild as finalize.snapshot and still finalize', async () => {
    mockRecomputeSnapshot.mockRejectedValueOnce(new Error('snapshot down'));
    const { db } = fakeDb({
      'game_events.select': endedLog,
      'games.select': { data: { team_id: 'team-1', season_id: 'season-1', league_game_id: null } },
      'seasons.select': { data: { name: 'Spring 2027' } },
      'league_members.select': { data: [{ league_id: 'league-1' }] },
    });

    expect(await finalizeGame(db, ARGS)).toEqual({ ok: true });
    expect(mockReportError).toHaveBeenCalledWith(
      'finalize.snapshot',
      expect.objectContaining({ message: 'snapshot down' }),
      expect.objectContaining({ gameId: 'game-1' }),
    );
  });
});

describe('refreshAfterGameResult', () => {
  it("should hand a league game's row to the league refresh", async () => {
    const { db } = fakeDb({ 'games.select': { data: { team_id: 'team-1', season_id: 's-1', league_game_id: 'lg-1' } } });

    await refreshAfterGameResult(db, 'game-1', 'coach-1');

    expect(mockRefreshLeagueGame).toHaveBeenCalledWith(db, 'lg-1', 'coach-1');
    expect(mockRunReconciliation).not.toHaveBeenCalled();
  });

  it('should reconcile and rebuild the leagues of any other game, from what the caller already read', async () => {
    const { db, calls } = fakeDb({
      'seasons.select': { data: { name: 'Spring 2027' } },
      'league_members.select': { data: [{ league_id: 'league-1' }] },
    });

    await refreshAfterGameResult(db, 'game-1', 'coach-1', { team_id: 'team-1', season_id: 's-1', league_game_id: null });

    expect(calls.some((c) => c.table === 'games')).toBe(false);
    expect(mockRunReconciliation).toHaveBeenCalledWith(db, 'game-1', 'coach-1');
    expect(mockRecomputeSnapshot).toHaveBeenCalledWith(db, 'league-1', 'Spring 2027');
  });

  it('should report a failed game read and not throw', async () => {
    const { db } = fakeDb({ 'games.select': { error: { message: 'connection reset' } } });

    await expect(refreshAfterGameResult(db, 'game-1', 'coach-1')).resolves.toBeUndefined();

    expect(mockReportError).toHaveBeenCalledWith('games.refresh', expect.anything(), expect.objectContaining({ gameId: 'game-1' }));
    expect(mockRefreshLeagueGame).not.toHaveBeenCalled();
  });

  it('should report a throwing league refresh and not throw', async () => {
    mockRefreshLeagueGame.mockRejectedValueOnce(new Error('boom'));
    const { db } = fakeDb();

    await expect(
      refreshAfterGameResult(db, 'game-1', 'coach-1', { team_id: 't', season_id: null, league_game_id: 'lg-1' }),
    ).resolves.toBeUndefined();

    expect(mockReportError).toHaveBeenCalledWith('games.refresh', expect.objectContaining({ message: 'boom' }), expect.anything());
  });
});
