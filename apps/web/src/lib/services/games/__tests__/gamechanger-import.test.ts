import { GAMECHANGER_GAME_EXPORT } from '@baseball/shared/src/integrations/gamechanger/__fixtures__/game-export';
import { fakeDb, type FakeCall, type FakeResult } from '@/lib/services/__tests__/fake-db';
import { STALE_EDIT_MESSAGE } from '@/lib/services/player-development/messages';
import {
  commitGameChangerImport,
  listImportableGames,
  previewGameChangerImport,
  removeGameImport,
} from '../gamechanger-import';

const mockRefreshAfterGameResult = jest.fn();
jest.mock('@/lib/games/finalize', () => ({
  ...jest.requireActual('@/lib/games/finalize'),
  refreshAfterGameResult: (...args: unknown[]) => mockRefreshAfterGameResult(...args),
}));
jest.mock('@/lib/league-games/refresh', () => ({ refreshLeagueGame: jest.fn() }));
jest.mock('@/lib/dual-scorekeeper/reconcile', () => ({ runReconciliationForGame: jest.fn() }));
jest.mock('@/lib/league-snapshot/recompute', () => ({ recomputeLeagueSnapshot: jest.fn() }));
const mockReportError = jest.fn();
jest.mock('@/lib/errors/report-error', () => ({
  reportError: (...args: unknown[]) => mockReportError(...args),
}));
const mockRosterAccess = jest.fn();
jest.mock('@/lib/roster-access', () => ({
  getRosterAccess: (...args: unknown[]) => mockRosterAccess(...args),
}));

const TEAM = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER_TEAM = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const GAME = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const SEASON = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const IMPORT_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const NEW_PLAYER = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
const COACH = 'coach-1';
const UPDATED_AT = '2026-12-01T10:00:00.123456+00:00';

/** File rows (line, jersey, last, first); line 3 Adams pitched 129 pitches, line 9 Gray caught 8 innings. */
const FILE_ROWS: Array<[number, number, string, string]> = [
  [3, 17, 'Adams', 'Alex'], [4, 3, 'Baker', 'Ben'], [5, 5, 'Cruz', 'Carl'],
  [6, 20, 'Diaz', 'Dan'], [7, 27, 'Evans', 'Eli'], [8, 2, 'Fox', 'Finn'],
  [9, 23, 'Gray', 'Gus'], [10, 24, 'Hill', 'Hank'], [11, 44, 'Ives', 'Ian'],
];
const playerIdFor = (line: number) => `00000000-0000-4000-8000-0000000000${String(line).padStart(2, '0')}`;
const ADAMS = playerIdFor(3);
const BAKER = playerIdFor(4);
const GRAY = playerIdFor(9);

const rosterRows = FILE_ROWS.map(([line, jersey, last, first]) => ({
  id: playerIdFor(line), first_name: first, last_name: last, jersey_number: jersey, is_active: true, team_id: TEAM,
}));
const membershipRows = FILE_ROWS.map(([line, jersey]) => ({ player_id: playerIdFor(line), is_active: true, jersey_number: jersey }));

function gameRow(overrides: Record<string, unknown> = {}) {
  return {
    id: GAME, team_id: TEAM, season_id: SEASON, updated_at: UPDATED_AT,
    opponent_name: 'Eagles', opponent_team_id: null,
    scheduled_at: '2026-11-20T23:00:00+00:00', time_zone: 'America/Chicago',
    status: 'scheduled', location_type: 'home', neutral_home_team: null,
    tournament_id: null, league_game_id: null, result_source: null,
    ...overrides,
  };
}

interface Setup {
  game?: Record<string, unknown>;
  role?: string;
  events?: Record<string, unknown>[];
  manualResult?: boolean;
  roster?: Record<string, unknown>[];
  memberships?: Record<string, unknown>[];
  rule?: FakeResult;
  rpc?: Record<string, FakeResult | FakeResult[]>;
  extra?: Record<string, FakeResult | ((call: FakeCall) => FakeResult)>;
}

function setup(options: Setup = {}) {
  const roster = options.roster ?? rosterRows;
  return fakeDb({
    'games.select': { data: options.game ?? gameRow() },
    'user_profiles.select': { data: { is_platform_admin: false } },
    'team_members.select': { data: { role: options.role ?? 'head_coach' } },
    'game_events.select': { data: options.events ?? [] },
    'league_game_manual_results.select': { data: options.manualResult ? { league_game_id: 'lg-1' } : null },
    'player_team_memberships.select': { data: options.memberships ?? membershipRows },
    'players.select': (call) =>
      call.filters.team_id ? { data: roster } : { data: [] },
    'rpc.resolve_team_compliance_rule': options.rule ?? { data: [] },
    'rpc.import_game_box_score_with_players': { data: '2026-12-02T10:00:00.654321+00:00' },
    'rpc.remove_game_import': { data: '2026-12-02T10:00:00.654321+00:00' },
    ...options.rpc,
    ...options.extra,
  });
}

const previewInput = { teamId: TEAM, gameId: GAME, fileName: 'game.csv', fileText: GAMECHANGER_GAME_EXPORT };
const allExisting = FILE_ROWS.map(([line]) => ({ line, kind: 'existing' as const, playerId: playerIdFor(line) }));
const commitInput = (decisions: unknown[] = allExisting) => ({
  ...previewInput, expectedUpdatedAt: UPDATED_AT, importId: IMPORT_ID, decisions,
});
/** Every function called that could write: all but the rule lookup. */
const writingRpcs = (calls: FakeCall[]) =>
  calls.filter((c) => c.table.startsWith('rpc.') && c.table !== 'rpc.resolve_team_compliance_rule');
const rpcCall = (calls: FakeCall[], name: string) => calls.find((c) => c.table === `rpc.${name}`);
const importArgs = (calls: FakeCall[]) => rpcCall(calls, 'import_game_box_score_with_players')?.payload as Record<string, unknown>;

beforeEach(() => {
  jest.clearAllMocks();
  mockRosterAccess.mockResolvedValue({ canView: true, canManage: true, role: 'head_coach' });
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('previewGameChangerImport', () => {
  it('should refuse a parent', async () => {
    const { db } = setup({ role: 'parent' });
    const result = await previewGameChangerImport(db, COACH, previewInput);
    expect(result).toMatchObject({ ok: false, code: 'forbidden' });
  });

  it("should answer not_found for another team's game", async () => {
    const { db } = setup({ game: gameRow({ team_id: OTHER_TEAM }) });
    const result = await previewGameChangerImport(db, COACH, previewInput);
    expect(result).toMatchObject({ ok: false, code: 'not_found' });
  });

  it('should refuse a game with plays scored in DiamondOS', async () => {
    const { db } = setup({
      game: gameRow({ status: 'completed' }),
      events: [
        { event_type: 'game_start', sequence_number: 1, payload: {} },
        { event_type: 'pitch', sequence_number: 2, payload: {} },
      ],
    });
    const result = await previewGameChangerImport(db, COACH, previewInput);
    expect(result).toEqual({
      ok: false, code: 'conflict', error: "This game has plays scored in DiamondOS, so it can't be imported.",
    });
  });

  it('should refuse a league game with a hand-entered result', async () => {
    const { db } = setup({ game: gameRow({ league_game_id: 'lg-1' }), manualResult: true });
    const result = await previewGameChangerImport(db, COACH, previewInput);
    expect(result).toMatchObject({ ok: false, code: 'conflict', error: 'This league game has a hand-entered result. Remove it first.' });
  });

  it('should accept a game whose plays were reset', async () => {
    const { db } = setup({
      events: [
        { event_type: 'game_start', sequence_number: 1, payload: {} },
        { event_type: 'game_reset', sequence_number: 2, payload: {} },
      ],
    });
    const result = await previewGameChangerImport(db, COACH, previewInput);
    expect(result.ok).toBe(true);
  });

  it('should answer invalid with the reader error for a file that is not an export', async () => {
    const { db } = setup();
    const result = await previewGameChangerImport(db, COACH, { ...previewInput, fileText: 'a,b\n1,2\n' });
    expect(result).toMatchObject({ ok: false, code: 'invalid' });
  });

  it('should describe the game, the roster and a suggestion per row', async () => {
    const { db } = setup();
    const result = await previewGameChangerImport(db, COACH, previewInput);
    if (!result.ok) throw new Error(result.error);
    expect(result.data.game).toEqual({
      id: GAME, scheduledAt: '2026-11-20T23:00:00+00:00', timeZone: 'America/Chicago', opponentName: 'Eagles',
      ourSide: 'home', leagueGame: false, hasSeason: true, updatedAt: UPDATED_AT, imported: false,
    });
    expect(result.data.parsed.players).toHaveLength(9);
    expect(result.data.roster).toHaveLength(9);
    expect(result.data.suggestions.find((s) => s.line === 3)).toEqual({
      line: 3, playerId: ADAMS, reason: 'jersey_and_last_name',
    });
  });

  it('should put us on the away side of an away game', async () => {
    const { db } = setup({ game: gameRow({ location_type: 'away' }) });
    const result = await previewGameChangerImport(db, COACH, previewInput);
    if (!result.ok) throw new Error(result.error);
    expect(result.data.game.ourSide).toBe('away');
  });

  it('should put us on the home side of a neutral game with no home team named', async () => {
    const { db } = setup({ game: gameRow({ location_type: 'neutral', neutral_home_team: null }) });
    const result = await previewGameChangerImport(db, COACH, previewInput);
    if (!result.ok) throw new Error(result.error);
    expect(result.data.game.ourSide).toBe('home');
  });

  it('should say a game with no season has none', async () => {
    const { db } = setup({ game: gameRow({ season_id: null }) });
    const result = await previewGameChangerImport(db, COACH, previewInput);
    if (!result.ok) throw new Error(result.error);
    expect(result.data.game.hasSeason).toBe(false);
  });

  it('should say a game is already imported and still offer it', async () => {
    const { db } = setup({
      game: gameRow({ status: 'completed' }),
      events: [
        { event_type: 'game_start', sequence_number: 1, payload: {} },
        { event_type: 'imported_game_summary', sequence_number: 2, payload: { source: 'gamechanger' }, occurred_at: UPDATED_AT },
        { event_type: 'game_end', sequence_number: 3, payload: {} },
      ],
    });
    const result = await previewGameChangerImport(db, COACH, previewInput);
    if (!result.ok) throw new Error(result.error);
    expect(result.data.game.imported).toBe(true);
  });

  it('should offer a former player as inactive, and one with an ended membership', async () => {
    const former = { id: playerIdFor(40), first_name: 'Zed', last_name: 'Old', jersey_number: 9, is_active: true, team_id: OTHER_TEAM };
    const { db } = setup({
      memberships: [...membershipRows, { player_id: former.id, is_active: false, jersey_number: 9 }],
      extra: {
        'players.select': (call: FakeCall) => (call.filters.team_id ? { data: rosterRows } : { data: [former] }),
      },
    });
    const result = await previewGameChangerImport(db, COACH, previewInput);
    if (!result.ok) throw new Error(result.error);
    expect(result.data.roster.find((c) => c.playerId === former.id)).toEqual({
      playerId: former.id, firstName: 'Zed', lastName: 'Old', jerseyNumber: 9, isActive: false,
    });
  });
});

describe('commitGameChangerImport', () => {
  it('should refuse a parent', async () => {
    const { db, calls } = setup({ role: 'parent' });
    const result = await commitGameChangerImport(db, COACH, commitInput(), 'web');
    expect(result).toMatchObject({ ok: false, code: 'forbidden' });
    expect(rpcCall(calls, 'import_game_box_score_with_players')).toBeUndefined();
  });

  it("should answer not_found for another team's game", async () => {
    const { db } = setup({ game: gameRow({ team_id: OTHER_TEAM }) });
    expect(await commitGameChangerImport(db, COACH, commitInput(), 'web')).toMatchObject({ ok: false, code: 'not_found' });
  });

  it('should refuse a game in progress', async () => {
    const { db, calls } = setup({ game: gameRow({ status: 'in_progress' }) });
    expect(await commitGameChangerImport(db, COACH, commitInput(), 'web')).toMatchObject({ ok: false, code: 'conflict' });
    expect(rpcCall(calls, 'import_game_box_score_with_players')).toBeUndefined();
  });

  it('should refuse a cancelled game', async () => {
    const { db, calls } = setup({ game: gameRow({ status: 'cancelled' }) });
    expect(await commitGameChangerImport(db, COACH, commitInput(), 'web')).toEqual({
      ok: false, code: 'conflict', error: "This game was cancelled, so it can't be imported.",
    });
    expect(rpcCall(calls, 'import_game_box_score_with_players')).toBeUndefined();
  });

  it('should refuse a row with no match', async () => {
    const { db, calls } = setup();
    const result = await commitGameChangerImport(db, COACH, commitInput(allExisting.slice(1)), 'web');
    expect(result).toEqual({ ok: false, code: 'invalid', error: 'Match every player in the file.' });
    expect(rpcCall(calls, 'import_game_box_score_with_players')).toBeUndefined();
  });

  it('should refuse a match for a row the file does not have', async () => {
    const { db } = setup();
    const extra = { line: 40, kind: 'existing' as const, playerId: playerIdFor(40) };
    const result = await commitGameChangerImport(db, COACH, commitInput([...allExisting, extra]), 'web');
    expect(result).toMatchObject({ ok: false, code: 'invalid' });
  });

  it("should refuse a match to a player who isn't on the team", async () => {
    const { db, calls } = setup({ roster: rosterRows.slice(1), memberships: membershipRows.slice(1) });
    const result = await commitGameChangerImport(db, COACH, commitInput(), 'web');
    expect(result).toMatchObject({ ok: false, code: 'invalid' });
    expect(rpcCall(calls, 'import_game_box_score_with_players')).toBeUndefined();
  });

  it('should import the box score on our side with the exact updated_at read', async () => {
    const { db, calls } = setup({ game: gameRow({ location_type: 'away' }) });
    const result = await commitGameChangerImport(db, COACH, commitInput(), 'web');
    expect(result).toEqual({ ok: true, data: { gameId: GAME } });

    const args = importArgs(calls);
    expect(args).toMatchObject({
      p_game_id: GAME, p_actor: COACH, p_device_id: 'web', p_expected_updated_at: UPDATED_AT,
      p_home_score: 9, p_away_score: 8,
    });
    const events = args.p_events as Array<{ event_type: string; inning: number; is_top_of_inning: boolean; payload: Record<string, unknown> }>;
    expect(events.map((e) => e.event_type)).toEqual([
      'game_start', 'imported_game_summary', ...Array(9).fill('imported_player_line'), 'game_end',
    ]);
    expect(events[1].payload).toMatchObject({ importId: IMPORT_ID, fileName: 'game.csv', ourSide: 'away', importedBy: COACH });
    expect(events[2].payload).toMatchObject({ playerId: ADAMS });
  });

  it('should write pitch counts with the rest the team rule asks for, and catcher innings', async () => {
    const rule = {
      id: 'rule-1', team_id: TEAM, rule_name: 'NFHS', max_pitches_per_day: 110,
      rest_day_thresholds: { '1': 0, '36': 1, '51': 2, '66': 3, '76': 4 },
      is_active: true, created_at: '2026-01-01T00:00:00Z',
    };
    const { db, calls } = setup({ rule: { data: [rule] } });
    await commitGameChangerImport(db, COACH, commitInput(), 'web');

    expect(rpcCall(calls, 'resolve_team_compliance_rule')?.payload).toEqual({ p_team_id: TEAM });
    const args = importArgs(calls);
    expect(args.p_pitch_counts).toEqual([
      { player_id: ADAMS, pitch_count: 129, required_rest_days: 4, can_pitch_next_day: false },
    ]);
    expect(args.p_catcher_innings).toEqual([{ player_id: GRAY, outs: 24 }]);
  });

  it('should leave the rest fields out when the team has no rule', async () => {
    const { db, calls } = setup();
    await commitGameChangerImport(db, COACH, commitInput(), 'web');
    expect(importArgs(calls).p_pitch_counts).toEqual([{ player_id: ADAMS, pitch_count: 129 }]);
  });

  it('should fail, and report, when the rule cannot be read', async () => {
    const { db, calls } = setup({ rule: { error: { message: 'connection reset' } } });
    const result = await commitGameChangerImport(db, COACH, commitInput(), 'web');
    expect(result).toMatchObject({ ok: false, code: 'failed' });
    expect(rpcCall(calls, 'import_game_box_score_with_players')).toBeUndefined();
    expect(mockReportError).toHaveBeenCalledWith('games.import', expect.anything(), expect.objectContaining({ gameId: GAME }));
  });

  it('should send no pitch counts or catcher innings for a game with no season', async () => {
    const { db, calls } = setup({ game: gameRow({ season_id: null }) });
    const result = await commitGameChangerImport(db, COACH, commitInput(), 'web');
    expect(result.ok).toBe(true);
    expect(importArgs(calls)).toMatchObject({ p_pitch_counts: [], p_catcher_innings: [] });
    expect(rpcCall(calls, 'resolve_team_compliance_rule')).toBeUndefined();
  });

  const withNewBaker = allExisting.map((d) =>
    d.line === 4
      ? { line: 4, kind: 'new' as const, newPlayerId: NEW_PLAYER, firstName: 'Ben', lastName: 'Baker', jerseyNumber: 3 }
      : d,
  );

  it('should send new players and the box score in one database call', async () => {
    const { db, calls } = setup();
    const result = await commitGameChangerImport(db, COACH, commitInput(withNewBaker), 'web');
    expect(result.ok).toBe(true);

    // Two calls would be two transactions: a refused import would leave its players on the roster.
    expect(writingRpcs(calls).map((c) => c.table)).toEqual([
      'rpc.import_game_box_score_with_players',
    ]);
    expect(importArgs(calls).p_new_players).toEqual([{
      id: NEW_PLAYER, first_name: 'Ben', last_name: 'Baker', jersey_number: 3,
      primary_position: null, bats: null, throws: null, graduation_year: null,
    }]);
    const events = importArgs(calls).p_events as Array<{ payload: Record<string, unknown> }>;
    expect(events[3].payload).toMatchObject({ playerId: NEW_PLAYER });
    expect(events.some((e) => e.payload.playerId === BAKER)).toBe(false);
  });

  it('should send no new players when every row matched the roster', async () => {
    const { db, calls } = setup();
    await commitGameChangerImport(db, COACH, commitInput(), 'web');
    expect(importArgs(calls).p_new_players).toEqual([]);
  });

  it('should name the jersey when a new player cannot be added', async () => {
    const { db } = setup({
      rpc: { 'rpc.import_game_box_score_with_players': { error: { code: '23505', hint: 'jersey_taken', details: NEW_PLAYER } } },
    });
    const result = await commitGameChangerImport(db, COACH, commitInput(withNewBaker), 'web');
    expect(result).toMatchObject({ ok: false, code: 'conflict', error: 'Jersey #3 is already taken on this team.' });
    expect(mockRefreshAfterGameResult).not.toHaveBeenCalled();
  });

  it('should refuse new players from someone who cannot manage the roster', async () => {
    mockRosterAccess.mockResolvedValueOnce({ canView: true, canManage: false, role: 'assistant_coach' });
    const { db, calls } = setup();
    const result = await commitGameChangerImport(db, COACH, commitInput(withNewBaker), 'web');
    expect(result).toMatchObject({ ok: false, code: 'forbidden' });
    expect(writingRpcs(calls)).toEqual([]);
  });

  it('should refuse a stale commit before adding any new player to the roster', async () => {
    const { db, calls } = setup({ game: gameRow({ updated_at: '2026-12-01T10:05:00.000001+00:00' }) });
    const decisions = allExisting.map((d) =>
      d.line === 4
        ? { line: 4, kind: 'new' as const, newPlayerId: NEW_PLAYER, firstName: 'Ben', lastName: 'Baker', jerseyNumber: 3 }
        : d,
    );
    const result = await commitGameChangerImport(db, COACH, commitInput(decisions), 'web');
    expect(result).toEqual({ ok: false, code: 'conflict', error: STALE_EDIT_MESSAGE });
    expect(writingRpcs(calls)).toEqual([]);
  });

  it('should compare updated_at exactly, so a microsecond difference is stale', async () => {
    const { db, calls } = setup({ game: gameRow({ updated_at: '2026-12-01T10:00:00.123457+00:00' }) });
    const result = await commitGameChangerImport(db, COACH, commitInput(), 'web');
    expect(result).toEqual({ ok: false, code: 'conflict', error: STALE_EDIT_MESSAGE });
    expect(rpcCall(calls, 'import_game_box_score_with_players')).toBeUndefined();
  });

  it("should refuse a new player whose id is another row's matched player, adding no one", async () => {
    const { db, calls } = setup();
    const decisions = allExisting.map((d) =>
      d.line === 4
        ? { line: 4, kind: 'new' as const, newPlayerId: ADAMS, firstName: 'Ben', lastName: 'Baker', jerseyNumber: 3 }
        : d,
    );
    const result = await commitGameChangerImport(db, COACH, commitInput(decisions), 'web');
    expect(result).toMatchObject({ ok: false, code: 'invalid' });
    expect(JSON.stringify(result)).toContain('Each new player needs its own id.');
    expect(writingRpcs(calls)).toEqual([]);
  });

  it('should answer a stale game as a conflict', async () => {
    const { db } = setup({
      rpc: { 'rpc.import_game_box_score_with_players': { error: { code: 'P0001', hint: 'game_changed', message: 'changed' } } },
    });
    const result = await commitGameChangerImport(db, COACH, commitInput(), 'web');
    expect(result).toEqual({ ok: false, code: 'conflict', error: STALE_EDIT_MESSAGE });
    expect(mockRefreshAfterGameResult).not.toHaveBeenCalled();
  });

  it("should answer a game the database won't import with its message", async () => {
    const message = "This game has plays scored in DiamondOS, so it can't be imported.";
    const { db } = setup({ rpc: { 'rpc.import_game_box_score_with_players': { error: { code: 'P0001', hint: 'game_not_importable', message } } } });
    expect(await commitGameChangerImport(db, COACH, commitInput(), 'web')).toEqual({ ok: false, code: 'conflict', error: message });
  });

  it('should answer refused input with the database message', async () => {
    const message = "Every pitcher and catcher must be a player of this game's team.";
    const { db } = setup({ rpc: { 'rpc.import_game_box_score_with_players': { error: { code: '22023', hint: 'invalid_import_input', message } } } });
    expect(await commitGameChangerImport(db, COACH, commitInput(), 'web')).toEqual({ ok: false, code: 'invalid', error: message });
  });

  it('should report any other database failure', async () => {
    const { db } = setup({ rpc: { 'rpc.import_game_box_score_with_players': { error: { code: 'XX000', message: 'boom' } } } });
    const result = await commitGameChangerImport(db, COACH, commitInput(), 'web');
    expect(result).toMatchObject({ ok: false, code: 'failed' });
    expect(mockReportError).toHaveBeenCalledWith('games.import', expect.anything(), expect.objectContaining({ gameId: GAME }));
  });

  it("should refresh the game's league and stats after importing", async () => {
    const { db } = setup({ game: gameRow({ league_game_id: 'lg-1' }) });
    await commitGameChangerImport(db, COACH, commitInput(), 'web');
    expect(mockRefreshAfterGameResult).toHaveBeenCalledWith(db, GAME, COACH, {
      team_id: TEAM, season_id: SEASON, league_game_id: 'lg-1',
    });
  });
});

describe('removeGameImport', () => {
  const removeInput = { gameId: GAME, expectedUpdatedAt: UPDATED_AT };

  it('should refuse a parent', async () => {
    const { db } = setup({ role: 'parent' });
    expect(await removeGameImport(db, COACH, removeInput, 'web')).toMatchObject({ ok: false, code: 'forbidden' });
  });

  it('should remove the import of a league game and refresh it', async () => {
    const { db, calls } = setup({ game: gameRow({ status: 'completed', league_game_id: 'lg-1' }) });
    const result = await removeGameImport(db, COACH, removeInput, 'web');
    expect(result).toEqual({ ok: true, data: { gameId: GAME } });
    expect(rpcCall(calls, 'remove_game_import')?.payload).toEqual({
      p_game_id: GAME, p_actor: COACH, p_device_id: 'web', p_expected_updated_at: UPDATED_AT,
    });
    expect(mockRefreshAfterGameResult).toHaveBeenCalledWith(db, GAME, COACH, {
      team_id: TEAM, season_id: SEASON, league_game_id: 'lg-1',
    });
  });

  it('should answer a game with no import', async () => {
    const { db } = setup({ rpc: { 'rpc.remove_game_import': { error: { code: 'P0001', hint: 'game_not_imported', message: 'x' } } } });
    expect(await removeGameImport(db, COACH, removeInput, 'web')).toEqual({
      ok: false, code: 'conflict', error: 'This game has no GameChanger import.',
    });
    expect(mockRefreshAfterGameResult).not.toHaveBeenCalled();
  });

  it('should answer a stale game as a conflict', async () => {
    const { db } = setup({ rpc: { 'rpc.remove_game_import': { error: { code: 'P0001', hint: 'game_changed', message: 'x' } } } });
    expect(await removeGameImport(db, COACH, removeInput, 'web')).toEqual({ ok: false, code: 'conflict', error: STALE_EDIT_MESSAGE });
  });
});

describe('listImportableGames', () => {
  const games = [
    gameRow({ id: 'g-new', scheduled_at: '2026-11-25T23:00:00+00:00' }),
    gameRow({ id: 'g-scored', scheduled_at: '2026-11-20T23:00:00+00:00', status: 'completed' }),
    gameRow({ id: 'g-imported', scheduled_at: '2026-11-15T23:00:00+00:00', status: 'completed' }),
    gameRow({ id: 'g-tournament', scheduled_at: '2026-11-10T23:00:00+00:00', tournament_id: 't-1' }),
    gameRow({ id: 'g-manual', scheduled_at: '2026-11-05T23:00:00+00:00', league_game_id: 'lg-1' }),
    gameRow({ id: 'g-cancelled', scheduled_at: '2026-11-01T23:00:00+00:00', status: 'cancelled' }),
  ];
  const lastEvent: Record<string, unknown> = {
    'g-scored': { sequence_number: 40, event_type: 'game_end' },
    'g-imported': { sequence_number: 12, event_type: 'game_end' },
  };
  const markers = [
    { game_id: 'g-imported', event_type: 'game_reset', sequence_number: 5 },
    { game_id: 'g-imported', event_type: 'imported_game_summary', sequence_number: 7 },
  ];

  function listSetup(role = 'head_coach') {
    return setup({
      role,
      extra: {
        'games.select': { data: games },
        'game_events.select': (call: FakeCall) =>
          call.filters.event_type ? { data: markers } : { data: lastEvent[call.filters.game_id as string] ?? null },
        'league_game_manual_results.select': { data: [{ league_game_id: 'lg-1' }] },
      },
    });
  }

  it('should refuse a parent', async () => {
    const { db } = listSetup('parent');
    expect(await listImportableGames(db, COACH, { teamId: TEAM })).toMatchObject({ ok: false, code: 'forbidden' });
  });

  it("should list the team's games newest first, each with why it can't be imported", async () => {
    const { db, calls } = listSetup();
    const result = await listImportableGames(db, COACH, { teamId: TEAM });
    if (!result.ok) throw new Error(result.error);

    const read = calls.find((c) => c.table === 'games');
    expect(read?.filters).toMatchObject({ team_id: TEAM });
    expect(read?.orders).toEqual(['scheduled_at']);
    expect(result.data.map((g) => [g.id, g.refusal, g.imported])).toEqual([
      ['g-new', null, false],
      ['g-scored', "This game has plays scored in DiamondOS, so it can't be imported.", false],
      ['g-imported', null, true],
      ['g-tournament', "Tournament games can't be imported from GameChanger yet.", false],
      ['g-manual', 'This league game has a hand-entered result. Remove it first.', false],
      ['g-cancelled', "This game was cancelled, so it can't be imported.", false],
    ]);
    expect(result.data[0]).toEqual({
      id: 'g-new', scheduledAt: '2026-11-25T23:00:00+00:00', timeZone: 'America/Chicago', opponentName: 'Eagles',
      status: 'scheduled', refusal: null, imported: false,
    });
  });
});
