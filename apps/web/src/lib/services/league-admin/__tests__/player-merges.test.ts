import type { SupabaseClient } from '@supabase/supabase-js';
import { fakeDb, type FakeCall, type FakeResult, type FakeResultFor } from '@/lib/services/__tests__/fake-db';
import { recomputeLeagueSnapshot } from '@/lib/league-snapshot/recompute';
import { rebuildImportedSeasonSnapshot } from '@/lib/league-snapshot/imported/rebuild-imported';
import { reportError } from '@/lib/errors/report-error';
import {
  combineHistoryPlayer,
  createPlayerMerge,
  listHistoryCombineCandidates,
  listMergeCandidates,
  listPlayerMerges,
  undoPlayerMerge,
} from '../player-merges';

jest.mock('@/lib/league-snapshot/recompute', () => ({ recomputeLeagueSnapshot: jest.fn() }));
jest.mock('@/lib/league-snapshot/imported/rebuild-imported', () => ({ rebuildImportedSeasonSnapshot: jest.fn() }));
jest.mock('@/lib/errors/report-error', () => ({ reportError: jest.fn() }));

const recompute = recomputeLeagueSnapshot as jest.Mock;
const rebuildImported = rebuildImportedSeasonSnapshot as jest.Mock;
const report = reportError as jest.Mock;

const LEAGUE = '11111111-1111-4111-8111-111111111111';
const DUP = '22222222-2222-4222-8222-222222222222';
const KEPT = '33333333-3333-4333-8333-333333333333';
const OTHER = '44444444-4444-4444-8444-444444444444';
const MERGE = '55555555-5555-4555-8555-555555555555';

type Row = Record<string, unknown>;

function line(playerId: string, season: string, over: Row = {}): Row {
  return {
    league_id: LEAGUE,
    season,
    source: 'live',
    scope: 'season',
    player_id: playerId,
    team_id: 'team-tigers',
    opponent_team_id: null,
    team_name: 'Tigers',
    first_name: playerId === KEPT ? 'Robert' : 'Bob',
    last_name: playerId === KEPT ? 'Smith' : '',
    public_opt_out: false,
    stats: {},
    plate_appearances: 10,
    innings_pitched_outs: 0,
    ...over,
  };
}

interface Setup {
  role?: 'league_admin' | 'league_manager' | null;
  platformAdmin?: boolean;
  lines?: Row[];
  seasons?: Array<{ season: string; has_live_play: boolean; has_import: boolean }>;
  merges?: Row[];
  rpc?: Record<string, { data?: unknown; error?: unknown }>;
  extra?: Record<string, FakeResult | FakeResultFor>;
}

const DEFAULT_SEASONS = [
  { season: 'Spring 2024', has_live_play: true, has_import: false },
  { season: 'Spring 2025', has_live_play: false, has_import: true },
  { season: 'Spring 2026', has_live_play: true, has_import: true },
];

function setup(s: Setup = {}) {
  const lines = s.lines ?? [];
  const { db: base, calls } = fakeDb({
    'league_staff.select': { data: s.role === null ? null : { role: s.role ?? 'league_admin', leagues: { id: LEAGUE, name: 'L' } } },
    'user_profiles.select': (call: FakeCall) =>
      call.filters.id && Array.isArray(call.filters.id)
        ? { data: [{ id: 'admin-1', first_name: 'Ada', last_name: 'Admin' }] }
        : { data: { is_platform_admin: s.platformAdmin ?? false } },
    'leagues.select': { data: { id: LEAGUE, name: 'L' } },
    'league_player_stat_snapshot.select': (call: FakeCall) => {
      if (call.filters.or !== undefined) return { data: lines.filter((l) => l.scope === 'season') };
      const ids = call.filters.player_id as string[] | string;
      const list = Array.isArray(ids) ? ids : [ids];
      return { data: lines.filter((l) => list.includes(l.player_id as string)) };
    },
    'league_player_merges.select': { data: s.merges ?? [] },
    'players.select': {
      data: [
        { id: DUP, first_name: 'Bob', last_name: '' },
        { id: KEPT, first_name: 'Robert', last_name: 'Smith' },
        { id: OTHER, first_name: 'Bobby', last_name: 'Jones' },
      ],
    },
    ...s.extra,
  });
  const rpcCalls: Array<{ fn: string; args: Row }> = [];
  const db = Object.assign(Object.create(null), base, {
    from: (table: string) => (base as unknown as { from: (t: string) => unknown }).from(table),
    rpc: (fn: string, args: Row) => {
      rpcCalls.push({ fn, args });
      if (fn === 'league_snapshot_seasons') return Promise.resolve({ data: s.seasons ?? DEFAULT_SEASONS, error: null });
      return Promise.resolve({ data: null, error: null, ...(s.rpc?.[fn] ?? {}) });
    },
  }) as SupabaseClient;
  return { db, calls, rpcCalls };
}

const hintError = (hint: string) => ({ error: { message: 'refused', code: 'P0001', hint } });

beforeEach(() => {
  recompute.mockReset().mockResolvedValue(undefined);
  rebuildImported.mockReset().mockResolvedValue(undefined);
  report.mockReset();
});

describe('createPlayerMerge', () => {
  const input = (seasons: 'all' | string[]) => ({ leagueId: LEAGUE, sourcePlayerId: DUP, targetPlayerId: KEPT, seasons });
  const dupLines = [
    line(DUP, 'Spring 2024'),
    line(DUP, 'Spring 2025', { source: 'import' }),
    line(DUP, 'Spring 2026'),
    line(KEPT, 'Spring 2023'),
  ];

  it('should refuse a league manager', async () => {
    const { db, rpcCalls } = setup({ role: 'league_manager', lines: dupLines });
    const result = await createPlayerMerge(db, 'mgr-1', input('all'));
    expect(result).toMatchObject({ ok: false, code: 'forbidden' });
    expect(rpcCalls.some((c) => c.fn === 'create_league_player_merge')).toBe(false);
  });

  it('should allow a platform admin', async () => {
    const { db } = setup({ role: null, platformAdmin: true, lines: dupLines, rpc: { create_league_player_merge: { data: MERGE } } });
    const result = await createPlayerMerge(db, 'pa-1', input(['Spring 2024']));
    expect(result).toEqual({ ok: true, data: { mergeId: MERGE, note: null } });
  });

  it.each([
    ['merge_source_has_account', 'This player has an app account. Open their page and combine the other record into them instead.'],
    ['merge_seasons_overlap', 'Some of these seasons are already combined into another player.'],
    ['merge_cycle', 'That would combine these players into each other.'],
    ['merge_different_accounts', 'These records belong to two different app accounts.'],
    ['merge_guest_player', "Guest players can't be combined."],
    ['merge_same_player', 'Pick a different player.'],
  ])('should map the %s refusal to a conflict message', async (hint, message) => {
    const { db } = setup({ lines: dupLines, rpc: { create_league_player_merge: hintError(hint) } });
    const result = await createPlayerMerge(db, 'admin-1', input(['Spring 2024']));
    expect(result).toEqual({ ok: false, code: 'conflict', error: message });
    expect(recompute).not.toHaveBeenCalled();
  });

  it('should refuse a kept player with no stats in this league', async () => {
    const { db, rpcCalls } = setup({ lines: [line(DUP, 'Spring 2024')] });
    const result = await createPlayerMerge(db, 'admin-1', { leagueId: LEAGUE, sourcePlayerId: DUP, targetPlayerId: OTHER, seasons: 'all' });
    expect(result).toEqual({ ok: false, code: 'invalid', error: 'The player to keep has no stats in this league.' });
    expect(rpcCalls.some((c) => c.fn === 'create_league_player_merge')).toBe(false);
  });

  it('should accept a kept player registered in the league with no stats', async () => {
    const { db, rpcCalls } = setup({
      lines: [line(DUP, 'Spring 2024')],
      extra: { 'league_players.select': { data: { player_id: OTHER } } },
      rpc: { create_league_player_merge: { data: MERGE } },
    });
    const result = await createPlayerMerge(db, 'admin-1', { leagueId: LEAGUE, sourcePlayerId: DUP, targetPlayerId: OTHER, seasons: 'all' });
    expect(result).toMatchObject({ ok: true });
    expect(rpcCalls.some((c) => c.fn === 'create_league_player_merge')).toBe(true);
  });

  it('should refuse a season the duplicate has no line in', async () => {
    const { db, rpcCalls } = setup({ lines: dupLines });
    const result = await createPlayerMerge(db, 'admin-1', input(['Fall 2019']));
    expect(result).toMatchObject({ ok: false, code: 'invalid' });
    expect(rpcCalls.some((c) => c.fn === 'create_league_player_merge')).toBe(false);
  });

  it('should send null seasons for an all-seasons combine', async () => {
    const { db, rpcCalls } = setup({ lines: dupLines, rpc: { create_league_player_merge: { data: MERGE } } });
    await createPlayerMerge(db, 'admin-1', input('all'));
    expect(rpcCalls.find((c) => c.fn === 'create_league_player_merge')?.args).toMatchObject({
      p_league_id: LEAGUE,
      p_source: DUP,
      p_target: KEPT,
      p_seasons: null,
      p_actor: 'admin-1',
    });
  });

  it('should rebuild live and imported seasons as each season has them', async () => {
    const { db } = setup({ lines: dupLines, rpc: { create_league_player_merge: { data: MERGE } } });
    await createPlayerMerge(db, 'admin-1', input(['Spring 2024', 'Spring 2025', 'Spring 2026']));
    expect(recompute.mock.calls.map((c) => c[2]).sort()).toEqual(['Spring 2024', 'Spring 2026']);
    expect(rebuildImported.mock.calls.map((c) => c[2]).sort()).toEqual(['Spring 2025', 'Spring 2026']);
  });

  it('should rebuild every season the duplicate has for an all-seasons combine', async () => {
    const { db } = setup({ lines: dupLines, rpc: { create_league_player_merge: { data: MERGE } } });
    await createPlayerMerge(db, 'admin-1', input('all'));
    expect(recompute.mock.calls.map((c) => c[2]).sort()).toEqual(['Spring 2024', 'Spring 2026']);
    expect(rebuildImported.mock.calls.map((c) => c[2]).sort()).toEqual(['Spring 2025', 'Spring 2026']);
  });

  it("should still rebuild a season's imports when its live rebuild fails", async () => {
    recompute.mockRejectedValue(new Error('boom'));
    const { db } = setup({ lines: dupLines, rpc: { create_league_player_merge: { data: MERGE } } });
    const result = await createPlayerMerge(db, 'admin-1', input(['Spring 2026']));
    expect(rebuildImported.mock.calls.map((c) => c[2])).toEqual(['Spring 2026']);
    expect(result).toMatchObject({ ok: true, data: { note: 'Combined. The stats will finish updating within six hours.' } });
  });

  it('should save and return a note when a rebuild fails', async () => {
    recompute.mockRejectedValue(new Error('boom'));
    const { db } = setup({ lines: dupLines, rpc: { create_league_player_merge: { data: MERGE } } });
    const result = await createPlayerMerge(db, 'admin-1', input(['Spring 2024']));
    expect(result).toEqual({
      ok: true,
      data: { mergeId: MERGE, note: 'Combined. The stats will finish updating within six hours.' },
    });
    expect(report).toHaveBeenCalledWith('league.player-merge', expect.any(Error), expect.anything());
  });
});

describe('undoPlayerMerge', () => {
  it('should rebuild the selected seasons of the undone combine', async () => {
    const { db, rpcCalls } = setup({
      merges: [{ id: MERGE, source_player_id: DUP, target_player_id: KEPT, seasons: ['Spring 2025'], created_at: 'x', created_by: 'admin-1' }],
    });
    const result = await undoPlayerMerge(db, 'admin-1', { leagueId: LEAGUE, mergeId: MERGE });
    expect(result).toEqual({ ok: true, data: { note: null } });
    expect(rpcCalls.find((c) => c.fn === 'undo_league_player_merge')?.args).toEqual({ p_league_id: LEAGUE, p_merge_id: MERGE, p_actor: 'admin-1' });
    expect(rebuildImported.mock.calls.map((c) => c[2])).toEqual(['Spring 2025']);
    expect(recompute).not.toHaveBeenCalled();
  });

  it("should rebuild the final kept player's seasons when undoing an all-seasons combine", async () => {
    const { db } = setup({
      merges: [
        { id: MERGE, source_player_id: DUP, target_player_id: KEPT, seasons: null, created_at: 'x', created_by: 'admin-1' },
        { id: 'm2', source_player_id: KEPT, target_player_id: OTHER, seasons: null, created_at: 'x', created_by: 'admin-1' },
      ],
      lines: [line(OTHER, 'Spring 2024'), line(OTHER, 'Spring 2026')],
    });
    await undoPlayerMerge(db, 'admin-1', { leagueId: LEAGUE, mergeId: MERGE });
    expect(recompute.mock.calls.map((c) => c[2]).sort()).toEqual(['Spring 2024', 'Spring 2026']);
  });

  it('should answer not found for a combine that is not active in this league', async () => {
    const { db } = setup({ merges: [] });
    const result = await undoPlayerMerge(db, 'admin-1', { leagueId: LEAGUE, mergeId: MERGE });
    expect(result).toMatchObject({ ok: false, code: 'not_found', error: 'This combine was already undone.' });
  });
});

describe('listMergeCandidates', () => {
  it('should offer only seasons shown from the duplicate\'s visible source', async () => {
    const { db } = setup({
      lines: [
        line(DUP, 'Spring 2024', { source: 'import' }),
        line(DUP, 'Spring 2025', { source: 'import' }),
        line(OTHER, 'Spring 2024', { source: 'import' }),
      ],
    });
    const result = await listMergeCandidates(db, 'admin-1', { leagueId: LEAGUE, targetPlayerId: KEPT, query: 'bob' });
    expect(result.ok).toBe(true);
    const candidates = result.ok ? result.data : [];
    expect(candidates.map((c) => c.playerId)).toEqual([DUP]);
    expect(candidates[0].seasons.map((s) => s.season)).toEqual(['Spring 2025']);
  });

  it('should mark seasons where the kept player also has a line', async () => {
    const { db } = setup({
      lines: [line(DUP, 'Spring 2024'), line(DUP, 'Spring 2026'), line(KEPT, 'Spring 2026')],
    });
    const result = await listMergeCandidates(db, 'admin-1', { leagueId: LEAGUE, targetPlayerId: KEPT, query: 'bob' });
    const seasons = result.ok ? result.data[0].seasons : [];
    expect(seasons.map((s) => [s.season, s.keptHasLine])).toEqual([
      ['Spring 2026', true],
      ['Spring 2024', false],
    ]);
  });

  it('should leave out the kept player', async () => {
    const { db } = setup({ lines: [line(KEPT, 'Spring 2024')] });
    const result = await listMergeCandidates(db, 'admin-1', { leagueId: LEAGUE, targetPlayerId: KEPT, query: 'rob' });
    expect(result).toEqual({ ok: true, data: [] });
  });
});

const registered = (id: string, first: string, last: string, team: string | null = null) => ({
  player_id: id,
  player: { id, first_name: first, last_name: last, team: team ? { id: 't', name: team, organization: null } : null },
});

describe('listHistoryCombineCandidates', () => {
  const input = { leagueId: LEAGUE, historyPlayerId: DUP, query: 'bob' };
  const list = async (s: Setup, query = 'bob') => {
    const { db, calls, rpcCalls } = setup(s);
    const result = await listHistoryCombineCandidates(db, 'admin-1', { ...input, query });
    return { result, calls, rpcCalls, data: result.ok ? result.data : [] };
  };

  it('should offer a registered player with no stats as "Free agent"', async () => {
    const { data } = await list({ extra: { 'league_players.select': { data: [registered(OTHER, 'Bobby', 'Jones')] } } });
    expect(data).toEqual([{ playerId: OTHER, name: 'Bobby Jones', teamLabel: 'Free agent', seasons: [], nameManagedHere: false }]);
  });

  it('should show the team name of a registered player on a team', async () => {
    const { data } = await list({ extra: { 'league_players.select': { data: [registered(OTHER, 'Bobby', 'Jones', 'Lions')] } } });
    expect(data[0].teamLabel).toBe('Lions');
  });

  it('should label a player with stats by the newest season teams', async () => {
    const { data } = await list({
      lines: [
        line(KEPT, 'Spring 2024', { team_name: 'Old', first_name: 'Bobby', last_name: 'Smith' }),
        line(KEPT, 'Spring 2026', { team_name: 'Tigers', first_name: 'Bobby', last_name: 'Smith' }),
      ],
    });
    expect(data).toMatchObject([{ playerId: KEPT, teamLabel: 'Tigers', seasons: ['Spring 2026', 'Spring 2024'] }]);
  });

  it('should filter registered players by every word, sending only the cleaned words to the database', async () => {
    const { calls, data } = await list(
      { extra: { 'league_players.select': { data: [registered(OTHER, 'Robert', 'Smith'), registered(KEPT, 'Robert', 'Jones')] } } },
      'rob%,smi',
    );
    expect(data.map((c) => c.playerId)).toEqual([OTHER]);
    const sent = JSON.stringify(calls.map((c) => c.filters));
    expect(sent).not.toContain('rob%,smi');
    expect(sent).toContain('or(first_name.ilike.%rob%,last_name.ilike.%rob%),or(first_name.ilike.%smi%,last_name.ilike.%smi%)');
  });

  it('should search registered players in the database by every word, not by reading the whole league', async () => {
    const { calls } = await list({ extra: { 'league_players.select': { data: [registered(OTHER, 'Bobby', 'Jones')] } } }, 'Bob Jo');
    const search = calls.find((c) => c.table === 'league_players');
    expect(search?.filters).toEqual({
      league_id: LEAGUE,
      'player.is_guest_only': false,
      'player.or':
        'and(or(first_name.ilike.%bob%,last_name.ilike.%bob%),or(first_name.ilike.%jo%,last_name.ilike.%jo%))',
    });
  });

  it('should send the second word to the snapshot search too, ordered by name', async () => {
    const { calls } = await list({}, 'John Zabriskie');
    const search = calls.find((c) => c.table === 'league_player_stat_snapshot' && c.filters.or !== undefined);
    expect(search?.filters.or).toBe(
      'and(or(first_name.ilike.%john%,last_name.ilike.%john%),or(first_name.ilike.%zabriskie%,last_name.ilike.%zabriskie%))',
    );
    expect(search?.orders).toEqual(['first_name', 'last_name', 'player_id']);
    expect(search?.range).toEqual([0, 199]);
  });

  it('should page the snapshot search past players with many season rows', async () => {
    // 250 rows of one player (a row per season and source) come before the match.
    const repeats = Array.from({ length: 250 }, (_, i) =>
      line(OTHER, `Season ${i}`, { first_name: 'Bobby', last_name: 'Aaron' }),
    );
    const { data, calls } = await list({
      lines: [...repeats, line(KEPT, 'Spring 2026', { first_name: 'Bobby', last_name: 'Zed' })],
      seasons: [{ season: 'Spring 2026', has_live_play: true, has_import: false }],
    });
    expect(data.map((c) => c.playerId)).toContain(KEPT);
    const pages = calls.filter((c) => c.table === 'league_player_stat_snapshot' && c.filters.or !== undefined);
    expect(pages.map((c) => c.range)).toEqual([[0, 199], [200, 399], [251, 450]]);
  });

  it('should answer failed when the registered player search fails', async () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const { result } = await list({ extra: { 'league_players.select': { error: { message: 'boom' } } } });
    expect(result).toMatchObject({ ok: false, code: 'failed' });
    spy.mockRestore();
  });

  it('should leave out the history player and players combined away for all seasons', async () => {
    const { data } = await list({
      lines: [line(DUP, 'Spring 2024')],
      merges: [
        { id: 'm1', source_player_id: OTHER, target_player_id: KEPT, seasons: null, created_at: 'x', created_by: null },
        { id: 'm2', source_player_id: MERGE, target_player_id: KEPT, seasons: ['Spring 2024'], created_at: 'x', created_by: null },
      ],
      extra: {
        'league_players.select': {
          data: [registered(DUP, 'Bob', 'A'), registered(OTHER, 'Bobby', 'Jones'), registered(MERGE, 'Bobbie', 'Lee')],
        },
      },
    });
    expect(data.map((c) => c.playerId)).toEqual([MERGE]);
  });

  it('should mark nameManagedHere from league_players_name_managed', async () => {
    const { data, rpcCalls } = await list({
      extra: { 'league_players.select': { data: [registered(OTHER, 'Bobby', 'Jones'), registered(KEPT, 'Bobby', 'Smith')] } },
      rpc: { league_players_name_managed: { data: [KEPT] } },
    });
    expect(data.map((c) => [c.playerId, c.nameManagedHere])).toEqual([
      [OTHER, false],
      [KEPT, true],
    ]);
    expect(rpcCalls.filter((c) => c.fn === 'league_players_name_managed')).toHaveLength(1);
  });

  it('should refuse managers', async () => {
    const { db } = setup({ role: 'league_manager' });
    expect(await listHistoryCombineCandidates(db, 'mgr', input)).toMatchObject({ ok: false, code: 'forbidden' });
  });
});

describe('combineHistoryPlayer', () => {
  const input = (useHistoryName = false) => ({ leagueId: LEAGUE, historyPlayerId: DUP, keptPlayerId: KEPT, useHistoryName });
  const lines = [line(DUP, 'Spring 2024'), line(KEPT, 'Spring 2026')];
  const combineRpc = (renamed: boolean) => ({ fn_combine_league_history_player: { data: { merge_id: MERGE, renamed } } });

  it('should refuse managers', async () => {
    const { db, rpcCalls } = setup({ role: 'league_manager', lines });
    expect(await combineHistoryPlayer(db, 'mgr', input())).toMatchObject({ ok: false, code: 'forbidden' });
    expect(rpcCalls.some((c) => c.fn === 'fn_combine_league_history_player')).toBe(false);
  });

  it('should pass the direction and name choice to the database', async () => {
    const { db, rpcCalls } = setup({ lines, rpc: combineRpc(true) });
    const result = await combineHistoryPlayer(db, 'admin-1', input(true));
    expect(result).toEqual({ ok: true, data: { mergeId: MERGE, note: null } });
    expect(rpcCalls.find((c) => c.fn === 'fn_combine_league_history_player')?.args).toEqual({
      p_league_id: LEAGUE,
      p_source: DUP,
      p_target: KEPT,
      p_use_source_name: true,
      p_actor: 'admin-1',
    });
  });

  it.each([
    ['merge_source_not_history', 'That player isn’t in this league’s history.'],
    ['merge_target_not_in_league', 'Pick a player in this league.'],
    ['rename_not_allowed', "This player's record is managed outside this league, so their name can't be changed here."],
    ['merge_source_has_account', 'This player has an app account. Open their page and combine the other record into them instead.'],
    ['merge_target_combined_away', 'That player was combined into another player. Pick the player they were combined into.'],
  ])('should map the %s refusal to a conflict message', async (hint, message) => {
    const { db } = setup({ lines, rpc: { fn_combine_league_history_player: hintError(hint) } });
    expect(await combineHistoryPlayer(db, 'admin-1', input())).toEqual({ ok: false, code: 'conflict', error: message });
    expect(recompute).not.toHaveBeenCalled();
  });

  it("should rebuild the kept player's seasons too when renamed", async () => {
    const { db } = setup({ lines, rpc: combineRpc(true) });
    await combineHistoryPlayer(db, 'admin-1', input(true));
    expect(recompute.mock.calls.map((c) => c[2]).sort()).toEqual(['Spring 2024', 'Spring 2026']);
  });

  it("should rebuild only the history player's seasons when not renamed", async () => {
    const { db } = setup({ lines, rpc: combineRpc(false) });
    await combineHistoryPlayer(db, 'admin-1', input());
    expect(recompute.mock.calls.map((c) => c[2])).toEqual(['Spring 2024']);
  });

  it('should answer failed when the database returns no result', async () => {
    const { db } = setup({ lines });
    const spy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await combineHistoryPlayer(db, 'admin-1', input())).toMatchObject({ ok: false, code: 'failed' });
    spy.mockRestore();
  });

  it('should return the saved note when a rebuild fails', async () => {
    recompute.mockRejectedValue(new Error('boom'));
    const { db } = setup({ lines, rpc: combineRpc(false) });
    const result = await combineHistoryPlayer(db, 'admin-1', input());
    expect(result).toEqual({ ok: true, data: { mergeId: MERGE, note: 'Combined. The stats will finish updating within six hours.' } });
  });
});

describe('listPlayerMerges', () => {
  it('should list combines whose chain ends at the page player', async () => {
    const { db } = setup({
      merges: [
        { id: 'm1', source_player_id: DUP, target_player_id: KEPT, seasons: ['Spring 2024'], created_at: '2026-12-01T00:00:00Z', created_by: 'admin-1' },
        { id: 'm2', source_player_id: KEPT, target_player_id: OTHER, seasons: null, created_at: '2026-12-02T00:00:00Z', created_by: 'admin-1' },
      ],
    });
    const result = await listPlayerMerges(db, 'admin-1', { leagueId: LEAGUE, targetPlayerId: OTHER });
    expect(result.ok && result.data.map((m) => [m.id, m.duplicateName, m.seasons])).toEqual([
      ['m2', 'Robert Smith', null],
      ['m1', 'Bob', ['Spring 2024']],
    ]);
  });
});
