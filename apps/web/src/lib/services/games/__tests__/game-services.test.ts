import type { SupabaseClient } from '@supabase/supabase-js';
import { loadGameDetail } from '../load-game-detail';
import { cancelGame } from '../cancel-game';
import { resetGame } from '../reset-game';
import { recalculateScores } from '../recalculate-scores';
import { resolveReconciliationConflict } from '../resolve-reconciliation-conflict';

const mockGetAuthorizedCoach = jest.fn();
const mockDeriveScores = jest.fn();
const mockPostEventAlert = jest.fn();
const mockGetGameWeaknesses = jest.fn();
const mockLoadReconciliation = jest.fn();

jest.mock('@/lib/games/finalize', () => ({
  getAuthorizedCoach: (...args: unknown[]) => mockGetAuthorizedCoach(...args),
  // Starting, correcting and ending a game admit scorekeepers too; these
  // tests stand the same mock in for both role checks.
  getAuthorizedFinalizer: (...args: unknown[]) => mockGetAuthorizedCoach(...args),
  deriveScoresFromEvents: (...args: unknown[]) => mockDeriveScores(...args),
}));
jest.mock('@/app/(app)/messages/notify', () => ({
  postEventAlert: (...args: unknown[]) => mockPostEventAlert(...args),
}));
jest.mock('@baseball/database', () => ({
  getGameWeaknesses: (...args: unknown[]) => mockGetGameWeaknesses(...args),
}));
jest.mock('@/lib/dual-scorekeeper/load', () => ({
  loadReconciliationForGame: (...args: unknown[]) => mockLoadReconciliation(...args),
}));
const mockRefreshLeagueGame = jest.fn();
jest.mock('@/lib/league-games/refresh', () => ({
  refreshLeagueGame: (...args: unknown[]) => mockRefreshLeagueGame(...args),
}));

const GAME_ID = '11111111-1111-4111-8111-111111111111';
const RECON_ID = '22222222-2222-4222-8222-222222222222';

type Op = 'select' | 'insert' | 'update';
interface Call { table: string; op: Op; filters: Record<string, unknown>; payload?: unknown }
type Result = { data?: unknown; error?: unknown; count?: number };

/** A Supabase client fake: results are keyed `table.op`, every call is recorded. */
function fakeDb(results: Record<string, Result | ((call: Call) => Result)>, rpcResult: Result = { error: null }) {
  const calls: Call[] = [];
  const rpcCalls: [string, unknown][] = [];
  const db = {
    from(table: string) {
      const call: Call = { table, op: 'select', filters: {} };
      calls.push(call);
      const resolve = () => {
        const entry = results[`${table}.${call.op}`];
        return Promise.resolve({ data: null, error: null, ...(typeof entry === 'function' ? entry(call) : entry) });
      };
      const builder: Record<string, unknown> = {
        select: () => builder,
        insert: (payload: unknown) => { call.op = 'insert'; call.payload = payload; return builder; },
        update: (payload: unknown) => { call.op = 'update'; call.payload = payload; return builder; },
        eq: (col: string, val: unknown) => { call.filters[col] = val; return builder; },
        in: (col: string, val: unknown) => { call.filters[col] = val; return builder; },
        order: () => builder,
        limit: () => builder,
        maybeSingle: resolve,
        single: resolve,
        then: (onFulfilled: (v: unknown) => unknown, onRejected?: (e: unknown) => unknown) =>
          resolve().then(onFulfilled, onRejected),
      };
      return builder;
    },
    rpc(name: string, args: unknown) {
      rpcCalls.push([name, args]);
      return Promise.resolve(rpcResult);
    },
  };
  return { db: db as unknown as SupabaseClient, calls, rpcCalls };
}

const gameRow = {
  id: GAME_ID,
  team_id: 'team-1',
  status: 'completed',
  opponent_name: 'Eagles',
  opponent_team_id: null,
  scheduled_at: '2026-10-20T23:00:00.000Z',
  time_zone: 'America/Chicago',
  location_type: 'home',
  neutral_home_team: null,
  venue_name: 'Field 2',
  notes: null,
  home_score: 2,
  away_score: 5,
  current_inning: 7,
  latitude: null,
  longitude: null,
  tournament_id: null,
};

const authorizedGame = { ...gameRow };

beforeEach(() => {
  jest.clearAllMocks();
  mockGetAuthorizedCoach.mockResolvedValue({ game: authorizedGame });
  mockLoadReconciliation.mockResolvedValue(null);
  mockGetGameWeaknesses.mockResolvedValue([]);
});

describe('loadGameDetail', () => {
  it('should hide a game from someone who is not on its team', async () => {
    const { db } = fakeDb({ 'games.select': { data: gameRow } });
    expect(await loadGameDetail(db, 'stranger', { gameId: GAME_ID }))
      .toEqual({ ok: false, code: 'not_found', error: 'Game not found.' });
  });

  it('should require an active membership', async () => {
    const { db, calls } = fakeDb({
      'games.select': { data: gameRow },
      'team_members.select': { data: { role: 'player' } },
    });
    await loadGameDetail(db, 'player-1', { gameId: GAME_ID });
    const membership = calls.find((c) => c.table === 'team_members');
    expect(membership?.filters).toMatchObject({ team_id: 'team-1', user_id: 'player-1', is_active: true });
  });

  it('should give a player the game without coach takeaways', async () => {
    const { db } = fakeDb({
      'games.select': { data: gameRow },
      'team_members.select': { data: { role: 'player' } },
      'game_lineups.select': { count: 9 },
    });
    const result = await loadGameDetail(db, 'player-1', { gameId: GAME_ID });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.viewer).toEqual({ isCoach: false });
    expect(result.data.hasLineup).toBe(true);
    expect(result.data.hasOpponentLineup).toBe(false);
    expect(result.data.takeaways).toBeNull();
    expect(result.data.game).toMatchObject({ id: GAME_ID, status: 'completed', venueName: 'Field 2', homeScore: 2 });
    expect(mockGetGameWeaknesses).not.toHaveBeenCalled();
  });

  it('should give a coach the top three takeaways and flag a loss', async () => {
    mockGetGameWeaknesses.mockResolvedValue(
      ['a', 'b', 'c', 'd'].map((code) => ({
        code, label: `L-${code}`, description: 'd', severity: 'high', score: 1,
        evidence: { metric: `m-${code}`, value: 1 }, suggestedDeficitSlugs: [], suggestedDeficitIds: [],
      })),
    );
    const { db } = fakeDb({
      'games.select': { data: gameRow },
      'team_members.select': { data: { role: 'assistant_coach' } },
    });
    const result = await loadGameDetail(db, 'coach-1', { gameId: GAME_ID });
    if (!result.ok) throw new Error(result.error);
    expect(result.data.takeaways?.lostGame).toBe(true); // home, 2–5
    expect(result.data.takeaways?.items.map((t) => t.code)).toEqual(['a', 'b', 'c']);
    expect(result.data.takeaways?.items[0]).toEqual({
      code: 'a', label: 'L-a', description: 'd', severity: 'high', metric: 'm-a',
    });
  });

  it('should report takeaways as unavailable when detection fails', async () => {
    mockGetGameWeaknesses.mockRejectedValue(new Error('boom'));
    const log = jest.spyOn(console, 'error').mockImplementation(() => {});
    const { db } = fakeDb({
      'games.select': { data: gameRow },
      'team_members.select': { data: { role: 'head_coach' } },
    });
    const result = await loadGameDetail(db, 'coach-1', { gameId: GAME_ID });
    log.mockRestore();
    if (!result.ok) throw new Error(result.error);
    expect(result.data.takeaways).toEqual({ lostGame: true, unavailable: true, items: [] });
  });

  it('should label reconciliation conflicts and let only the home coach override', async () => {
    mockLoadReconciliation.mockResolvedValue({
      reconciliationId: RECON_ID,
      homeGameId: GAME_ID,
      awayGameId: 'away-game',
      conflicts: [
        { kind: 'final_score', side: 'home', homeLog: 2, awayLog: 3 },
        { kind: 'team_hits', side: 'away', homeLog: 6, awayLog: 7 },
      ],
      overrides: [{ key: 'team_hits:away', useAwayValue: true }],
      homeTeamLabel: 'Huskies',
      awayTeamLabel: 'Eagles',
      viewerOnHomeSide: true,
      canSettle: true,
    });
    const coach = fakeDb({ 'games.select': { data: gameRow }, 'team_members.select': { data: { role: 'head_coach' } } });
    const coachResult = await loadGameDetail(coach.db, 'coach-1', { gameId: GAME_ID });
    if (!coachResult.ok) throw new Error(coachResult.error);
    expect(coachResult.data.reconciliation).toEqual({
      reconciliationId: RECON_ID,
      homeTeamLabel: 'Huskies',
      awayTeamLabel: 'Eagles',
      canOverride: true,
      conflicts: [
        { key: 'final_score:home', label: 'Final score — home runs', homeLog: 2, awayLog: 3, overridden: false, settled: false },
        { key: 'team_hits:away', label: 'Team hits — away', homeLog: 6, awayLog: 7, overridden: true, settled: true },
      ],
    });

    mockLoadReconciliation.mockResolvedValue({ ...(await mockLoadReconciliation()), canSettle: false });
    const parent = fakeDb({ 'games.select': { data: gameRow }, 'team_members.select': { data: { role: 'parent' } } });
    const parentResult = await loadGameDetail(parent.db, 'parent-1', { gameId: GAME_ID });
    if (!parentResult.ok) throw new Error(parentResult.error);
    expect(parentResult.data.reconciliation?.canOverride).toBe(false);
  });

  it("should name players and show a player's whole line on the away value once any of it is accepted", async () => {
    mockLoadReconciliation.mockResolvedValue({
      reconciliationId: RECON_ID,
      homeGameId: GAME_ID,
      awayGameId: 'away-game',
      conflicts: [
        { kind: 'player_batting', playerId: 'p-ada', stat: 'hits', homeLog: 1, awayLog: 2 },
        { kind: 'player_batting', playerId: 'p-ada', stat: 'rbi', homeLog: 0, awayLog: 1 },
        { kind: 'player_pitching', playerId: 'p-unknown-123', stat: 'strikeouts', homeLog: 4, awayLog: 5 },
      ],
      overrides: [{ key: 'player_batting:p-ada:rbi', useAwayValue: true }],
      homeTeamLabel: 'Huskies',
      awayTeamLabel: 'Eagles',
      viewerOnHomeSide: true,
      canSettle: true,
      playerNames: { 'p-ada': 'Ada Abbott' },
    });
    const coach = fakeDb({ 'games.select': { data: gameRow }, 'team_members.select': { data: { role: 'head_coach' } } });
    const result = await loadGameDetail(coach.db, 'coach-1', { gameId: GAME_ID });
    if (!result.ok) throw new Error(result.error);
    expect(result.data.reconciliation?.conflicts.map((c) => [c.label, c.overridden, c.settled])).toEqual([
      ['Batting · hits (Ada Abbott)', true, true],
      ['Batting · rbi (Ada Abbott)', true, true],
      ['Pitching · strikeouts (player p-unknow)', false, false],
    ]);
  });

  it('should show a conflict kept at the home value as settled', async () => {
    mockLoadReconciliation.mockResolvedValue({
      reconciliationId: RECON_ID,
      homeGameId: GAME_ID,
      awayGameId: 'away-game',
      conflicts: [{ kind: 'final_score', side: 'home', homeLog: 2, awayLog: 3 }],
      overrides: [{ key: 'final_score:home', useAwayValue: false }],
      homeTeamLabel: 'Huskies',
      awayTeamLabel: 'Eagles',
      viewerOnHomeSide: true,
      canSettle: true,
      playerNames: {},
    });
    const coach = fakeDb({ 'games.select': { data: gameRow }, 'team_members.select': { data: { role: 'head_coach' } } });
    const result = await loadGameDetail(coach.db, 'coach-1', { gameId: GAME_ID });
    if (!result.ok) throw new Error(result.error);
    expect(result.data.reconciliation?.conflicts).toEqual([
      expect.objectContaining({ key: 'final_score:home', overridden: false, settled: true }),
    ]);
  });
});

describe('cancelGame', () => {
  it('should refuse a non-coach without touching the game', async () => {
    mockGetAuthorizedCoach.mockResolvedValue({ error: 'Only coaches can perform this action.', code: 'forbidden' });
    const { db, calls } = fakeDb({});
    expect(await cancelGame(db, 'player-1', { gameId: GAME_ID }))
      .toEqual({ ok: false, code: 'forbidden', error: 'Only coaches can perform this action.' });
    expect(calls.filter((c) => c.op === 'update')).toHaveLength(0);
  });

  it('should cancel the game and notify the team when asked', async () => {
    const { db, calls } = fakeDb({});
    expect(await cancelGame(db, 'coach-1', { gameId: GAME_ID, notifyTeam: true }))
      .toEqual({ ok: true, data: { gameId: GAME_ID } });
    const update = calls.find((c) => c.table === 'games' && c.op === 'update');
    expect(update?.payload).toMatchObject({ status: 'cancelled' });
    expect(update?.filters).toEqual({ id: GAME_ID });
    expect(mockPostEventAlert).toHaveBeenCalledWith(db, 'team-1', 'coach-1', expect.stringContaining('Eagles'));
  });

  it('should say when the team was not notified of the cancellation', async () => {
    const { db } = fakeDb({});
    mockPostEventAlert.mockResolvedValueOnce('no_team_channel');
    expect(await cancelGame(db, 'coach-1', { gameId: GAME_ID, notifyTeam: true }))
      .toEqual({ ok: true, data: { gameId: GAME_ID, teamAlertProblem: 'no_team_channel' } });
  });

  it('should leave cancelling a league game to League Games', async () => {
    mockGetAuthorizedCoach.mockResolvedValue({ game: { ...authorizedGame, status: 'scheduled', league_game_id: 'lg-1' } });
    const { db, calls } = fakeDb({});
    expect(await cancelGame(db, 'coach-1', { gameId: GAME_ID, notifyTeam: true }))
      .toEqual({ ok: false, code: 'conflict', error: 'League admins cancel league games from League Games.' });
    expect(calls.filter((c) => c.op === 'update')).toHaveLength(0);
    expect(mockPostEventAlert).not.toHaveBeenCalled();
  });

  it('should not announce a cancelled game against a TBD opponent', async () => {
    mockGetAuthorizedCoach.mockResolvedValue({ game: { ...authorizedGame, opponent_name: '  ' } });
    const { db } = fakeDb({});
    await cancelGame(db, 'coach-1', { gameId: GAME_ID, notifyTeam: true });
    expect(mockPostEventAlert).not.toHaveBeenCalled();
  });
});

describe('resetGame', () => {
  it('should refuse to reset a game that has not started', async () => {
    mockGetAuthorizedCoach.mockResolvedValue({ game: { ...authorizedGame, status: 'scheduled' } });
    const { db, calls } = fakeDb({});
    expect(await resetGame(db, 'coach-1', { gameId: GAME_ID }, 'mobile'))
      .toEqual({ ok: false, code: 'conflict', error: 'Game is already in scheduled state.' });
    expect(calls.filter((c) => c.op !== 'select')).toHaveLength(0);
  });

  it('should refuse a row whose result the league wrote and a finished league book', async () => {
    for (const game of [
      { ...authorizedGame, status: 'completed', league_game_id: 'lg-1', result_source: 'manual' },
      { ...authorizedGame, status: 'completed', league_game_id: 'lg-1', result_source: null },
    ]) {
      mockGetAuthorizedCoach.mockResolvedValue({ game });
      const { db, calls } = fakeDb({});
      expect(await resetGame(db, 'coach-1', { gameId: GAME_ID }, 'web')).toMatchObject({ ok: false, code: 'conflict' });
      expect(calls.filter((c) => c.op !== 'select')).toHaveLength(0);
    }
  });

  // The import's markers are read with an event_type filter; the last event without one.
  const eventsRead = (markers: Record<string, unknown>[] | Result, last: Result = { data: { sequence_number: 4 } }) =>
    (call: Call): Result =>
      call.filters.event_type ? (Array.isArray(markers) ? { data: markers } : markers) : last;

  it('should refuse an imported game, which only removing the import resets', async () => {
    const { db, calls } = fakeDb({
      'game_events.select': eventsRead([
        { game_id: GAME_ID, event_type: 'imported_game_summary', sequence_number: 2, payload: { source: 'gamechanger' } },
      ]),
    });
    expect(await resetGame(db, 'coach-1', { gameId: GAME_ID }, 'web')).toEqual({
      ok: false, code: 'conflict', error: 'This game was imported from GameChanger. Remove the import instead.',
    });
    expect(calls.find((c) => c.table === 'game_events' && c.op === 'select')?.filters).toMatchObject({
      game_id: GAME_ID, event_type: ['game_reset', 'imported_game_summary'],
    });
    expect(calls.filter((c) => c.op !== 'select')).toHaveLength(0);
  });

  it('should reset a game whose import a later reset took out', async () => {
    const { db, calls } = fakeDb({
      'game_events.select': eventsRead([
        { game_id: GAME_ID, event_type: 'imported_game_summary', sequence_number: 2, payload: {} },
        { game_id: GAME_ID, event_type: 'game_reset', sequence_number: 5, payload: {} },
      ]),
    });
    expect(await resetGame(db, 'coach-1', { gameId: GAME_ID }, 'web')).toMatchObject({ ok: true });
    expect(calls.some((c) => c.table === 'game_events' && c.op === 'insert')).toBe(true);
  });

  it('should fail, writing nothing, when the log cannot be read', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const { db, calls } = fakeDb({ 'game_events.select': eventsRead({ error: { message: 'connection reset' } }) });
    expect(await resetGame(db, 'coach-1', { gameId: GAME_ID }, 'web')).toMatchObject({ ok: false, code: 'failed' });
    expect(calls.filter((c) => c.op !== 'select')).toHaveLength(0);
  });

  it('should still reset a league book that is in progress', async () => {
    mockGetAuthorizedCoach.mockResolvedValue({ game: { ...authorizedGame, status: 'in_progress', league_game_id: 'lg-1', result_source: null } });
    const { db, calls } = fakeDb({ 'game_events.select': eventsRead([], { data: { sequence_number: 3 } }) });
    expect(await resetGame(db, 'coach-1', { gameId: GAME_ID }, 'web')).toMatchObject({ ok: true });
    expect(calls.some((c) => c.table === 'game_events' && c.op === 'insert')).toBe(true);
  });

  it('should answer a full year as the game limit when a cancelled game is reset', async () => {
    mockGetAuthorizedCoach.mockResolvedValue({ game: { ...authorizedGame, status: 'cancelled' } });
    const { db, calls } = fakeDb({
      'game_events.select': eventsRead([], { data: null }),
      'games.update': { error: { code: 'P0001', hint: 'game_limit_reached', details: '2027', message: 'full' } },
    });
    expect(await resetGame(db, 'coach-1', { gameId: GAME_ID }, 'web')).toEqual({
      ok: false, code: 'conflict', error: "This team's plan includes 10 games a year, and 2027 is full. Upgrade to add more.",
    });
    // The order the database's own test follows (game-limit.test.sql): the event, then the status.
    expect(calls.filter((c) => c.op !== 'select').map((c) => `${c.table}.${c.op}`)).toEqual(['game_events.insert', 'games.update']);
  });

  it('should append a game_reset event after the last one and reschedule the game', async () => {
    const { db, calls } = fakeDb({ 'game_events.select': eventsRead([], { data: { sequence_number: 41 } }) });
    expect(await resetGame(db, 'coach-1', { gameId: GAME_ID }, 'device-9'))
      .toEqual({ ok: true, data: { gameId: GAME_ID } });
    const insert = calls.find((c) => c.table === 'game_events' && c.op === 'insert');
    expect(insert?.payload).toMatchObject({
      game_id: GAME_ID, sequence_number: 42, event_type: 'game_reset', device_id: 'device-9', created_by: 'coach-1',
      payload: { resetBy: 'coach-1', previousStatus: 'completed' },
    });
    const update = calls.find((c) => c.table === 'games' && c.op === 'update');
    expect(update?.payload).toMatchObject({ status: 'scheduled', home_score: 0, away_score: 0 });
  });
});

describe('recalculateScores', () => {
  it('should store the scores replayed from the event log', async () => {
    mockDeriveScores.mockResolvedValue({ homeScore: 7, awayScore: 4 });
    const { db, calls } = fakeDb({});
    expect(await recalculateScores(db, 'coach-1', { gameId: GAME_ID }))
      .toEqual({ ok: true, data: { gameId: GAME_ID, homeScore: 7, awayScore: 4 } });
    const update = calls.find((c) => c.table === 'games' && c.op === 'update');
    expect(update?.payload).toMatchObject({ home_score: 7, away_score: 4 });
    expect(mockRefreshLeagueGame).not.toHaveBeenCalled();
  });

  it('should refuse a row whose result the league wrote', async () => {
    mockGetAuthorizedCoach.mockResolvedValue({ game: { ...authorizedGame, league_game_id: 'lg-1', result_source: 'paired' } });
    const { db, calls } = fakeDb({});
    expect(await recalculateScores(db, 'coach-1', { gameId: GAME_ID })).toMatchObject({ ok: false, code: 'conflict' });
    expect(calls.filter((c) => c.op === 'update')).toHaveLength(0);
    expect(mockDeriveScores).not.toHaveBeenCalled();
  });

  it("should refresh the league game after recalculating a team's finished league book", async () => {
    mockGetAuthorizedCoach.mockResolvedValue({ game: { ...authorizedGame, league_game_id: 'lg-1', result_source: null } });
    mockDeriveScores.mockResolvedValue({ homeScore: 2, awayScore: 1 });
    const { db } = fakeDb({});
    expect(await recalculateScores(db, 'coach-1', { gameId: GAME_ID })).toMatchObject({ ok: true });
    expect(mockRefreshLeagueGame).toHaveBeenCalledWith(db, 'lg-1', 'coach-1');
  });
});

describe('resolveReconciliationConflict', () => {
  const recon = {
    id: RECON_ID,
    home_game_id: GAME_ID,
    conflicts: [{ kind: 'final_score', side: 'home', homeLog: 2, awayLog: 3 }],
  };
  const input = { reconciliationId: RECON_ID, conflictKey: 'final_score:home', useAwayValue: true };

  it('should report a missing reconciliation as not found', async () => {
    const { db } = fakeDb({});
    expect(await resolveReconciliationConflict(db, 'coach-1', input))
      .toEqual({ ok: false, code: 'not_found', error: 'Reconciliation not found.' });
  });

  // The home game of a paired game outside a league, and the actor's seats on its team.
  const settler = (role: string | null): Record<string, Result> => ({
    'games.select': { data: { team_id: 'team-1', league_game_id: null } },
    'user_profiles.select': { data: { is_platform_admin: false } },
    'team_members.select': { data: role ? [{ team_id: 'team-1', role }] : [] },
  });

  it('should only let the home coach override', async () => {
    const { db, rpcCalls } = fakeDb({ ...settler(null), 'game_reconciliations.select': { data: recon } });
    expect(await resolveReconciliationConflict(db, 'away-coach', input))
      .toEqual({ ok: false, code: 'forbidden', error: 'Only the home team coach can resolve conflicts.' });
    expect(rpcCalls).toHaveLength(0);
  });

  it('should reject a key that is no longer a current conflict', async () => {
    const { db, rpcCalls } = fakeDb({ ...settler('head_coach'), 'game_reconciliations.select': { data: recon } });
    const result = await resolveReconciliationConflict(db, 'coach-1', { ...input, conflictKey: 'team_hits:home' });
    expect(result).toEqual({ ok: false, code: 'conflict', error: 'That conflict no longer exists — reload the game.' });
    expect(rpcCalls).toHaveLength(0);
  });

  it('should save the override through the atomic RPC', async () => {
    const { db, rpcCalls } = fakeDb({ ...settler('head_coach'), 'game_reconciliations.select': { data: recon } });
    expect(await resolveReconciliationConflict(db, 'coach-1', input))
      .toEqual({ ok: true, data: { homeGameId: GAME_ID } });
    expect(rpcCalls).toEqual([['set_reconciliation_override', {
      p_reconciliation_id: RECON_ID, p_key: 'final_score:home', p_use_away: true, p_resolved_by: 'coach-1',
    }]]);
  });

  describe('per player', () => {
    const playerRecon = {
      ...recon,
      conflicts: [
        { kind: 'player_batting', playerId: 'a1', stat: 'hits', homeLog: 1, awayLog: 2 },
        { kind: 'player_pitching', playerId: 'a1', stat: 'strikeouts', homeLog: 3, awayLog: 4 },
        { kind: 'player_batting', playerId: 'b2', stat: 'hits', homeLog: 0, awayLog: 1 },
      ],
    };
    const keysWritten = (rpcCalls: [string, unknown][]) =>
      rpcCalls.map(([, args]) => [(args as { p_key: string }).p_key, (args as { p_use_away: boolean }).p_use_away]);

    it("should accept a player's whole line on every one of their conflicts", async () => {
      const { db, rpcCalls } = fakeDb({ ...settler('head_coach'), 'game_reconciliations.select': { data: playerRecon } });
      const result = await resolveReconciliationConflict(db, 'coach-1', {
        reconciliationId: RECON_ID, conflictKey: 'player_batting:a1:hits', useAwayValue: true,
      });
      expect(result.ok).toBe(true);
      expect(keysWritten(rpcCalls)).toEqual([
        ['player_batting:a1:hits', true],
        ['player_pitching:a1:strikeouts', true],
      ]);
    });

    it("should record the home line on every conflict of that player and no one else's", async () => {
      const { db, rpcCalls } = fakeDb({ ...settler('head_coach'), 'game_reconciliations.select': { data: playerRecon } });
      const result = await resolveReconciliationConflict(db, 'coach-1', {
        reconciliationId: RECON_ID, conflictKey: 'player_batting:a1:hits', useAwayValue: false,
      });
      expect(result.ok).toBe(true);
      expect(keysWritten(rpcCalls)).toEqual([
        ['player_batting:a1:hits', false],
        ['player_pitching:a1:strikeouts', false],
      ]);
    });
  });
});
