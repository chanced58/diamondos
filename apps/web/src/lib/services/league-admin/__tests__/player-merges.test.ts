import type { SupabaseClient } from '@supabase/supabase-js';
import { fakeDb, type FakeCall, type FakeResult, type FakeResultFor } from '@/lib/services/__tests__/fake-db';
import { recomputeLeagueSnapshot } from '@/lib/league-snapshot/recompute';
import { rebuildImportedSeasonSnapshot } from '@/lib/league-snapshot/imported/rebuild-imported';
import { reportError } from '@/lib/errors/report-error';
import { createPlayerMerge, listMergeCandidates, listPlayerMerges, undoPlayerMerge } from '../player-merges';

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
