/**
 * The league home and team page against a fake Supabase client: checks which
 * player snapshot scope each one reads — leaderboards the whole-season line,
 * the team page the line for that team.
 */
import { mockColumn } from './mock-snapshot-seasons';

type Row = Record<string, unknown>;

const mockTables: Record<string, Row[]> = {};
let mockRpcFails = false;
const mockCalls: Array<{ table: string; eq: Record<string, unknown>; range?: [number, number] }> = [];

function mockBuilder(table: string) {
  const call: (typeof mockCalls)[number] = { table, eq: {} };
  mockCalls.push(call);
  let single = false;
  const result = () => {
    const matched = (mockTables[table] ?? []).filter((r) => Object.entries(call.eq).every(([k, v]) => mockColumn(r, k) === v));
    const rows = call.range ? matched.slice(call.range[0], call.range[1] + 1) : matched;
    return single ? { data: rows[0] ?? null, error: null } : { data: rows, error: null };
  };
  const b = {
    select: () => b,
    eq: (col: string, val: unknown) => ((call.eq[col] = val), b),
    in: () => b,
    is: () => b,
    order: () => b,
    limit: () => b,
    range: (from: number, to: number) => ((call.range = [from, to]), b),
    maybeSingle: () => ((single = true), b),
    then: (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
      Promise.resolve(result()).then(resolve, reject),
  };
  return b;
}

jest.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from: (t: string) => mockBuilder(t),
    rpc: async (_fn: string, args: { p_league_id: string }) =>
      mockRpcFails
        ? { data: null, error: { message: 'rpc down' } }
        : jest.requireActual('./mock-snapshot-seasons').mockSnapshotSeasons(mockTables, args.p_league_id),
  }),
}));

import { getLeagueHomeData } from '../load';
import { getTeamStatPageData } from '../team-load';
import { PLAYER_SNAPSHOT_PAGE } from '../player-snapshots';

const LEAGUE = {
  id: 'L1', slug: 'lg', name: 'League', visibility: 'public', current_season: '2027',
  level: null, home_theme: {}, leader_config: {}, logo_url: null,
};

const standing = (team_id: string, team_name: string) => ({
  league_id: 'L1', season: '2027', team_id, team_name, opponent_team_id: null, division_id: null,
  wins: 5, losses: 5, ties: 0, win_pct: 0.5, runs_for: 0, runs_against: 0,
});

/** t1 was traded from the Owls to the Hawks: a line per team and one season line under the Hawks. */
const snap = (scope: string, team_id: string, team_name: string, plate_appearances: number) => ({
  league_id: 'L1', season: '2027', scope, player_id: 't1', first_name: 'Tia', last_name: 'Traded',
  public_opt_out: false, team_id, team_name, stats: { avg: 0.5 }, plate_appearances, innings_pitched_outs: 0,
});

beforeEach(() => {
  mockRpcFails = false;
  mockCalls.length = 0;
  for (const k of Object.keys(mockTables)) delete mockTables[k];
  mockTables.leagues = [LEAGUE];
  mockTables.league_standings_snapshot = [standing('hawks', 'Hawks'), standing('owls', 'Owls')];
  mockTables.league_player_stat_snapshot = [
    snap('team', 'owls', 'Owls', 12),
    snap('team', 'hawks', 'Hawks', 18),
    snap('season', 'hawks', 'Hawks', 30),
  ];
  mockTables.teams = [{ id: 'owls', name: 'Owls', logo_url: null }];
});

describe('player snapshot scope', () => {
  it("should rank the league's leaders on each player's whole-season line", async () => {
    const result = await getLeagueHomeData('lg', true, '2027');
    if (!('ok' in result)) throw new Error('expected data');
    const playerRead = mockCalls.find((c) => c.table === 'league_player_stat_snapshot');
    expect(playerRead?.eq).toEqual({ league_id: 'L1', season: '2027', source: 'live', scope: 'season' });
  });

  it('should read every page of whole-season lines, as the League Stats page does', async () => {
    mockTables.league_player_stat_snapshot = Array.from({ length: PLAYER_SNAPSHOT_PAGE + 5 }, (_, i) => ({
      ...snap('season', 'hawks', 'Hawks', 30),
      player_id: `p${String(i).padStart(5, '0')}`,
    }));
    const result = await getLeagueHomeData('lg', true, '2027');
    if (!('ok' in result)) throw new Error('expected data');
    const pages = mockCalls.filter((c) => c.table === 'league_player_stat_snapshot').map((c) => c.range);
    expect(pages).toEqual([
      [0, PLAYER_SNAPSHOT_PAGE - 1],
      [PLAYER_SNAPSHOT_PAGE, 2 * PLAYER_SNAPSHOT_PAGE - 1],
    ]);
  });

  it('should send no qualifying minimums with the leader rows', async () => {
    const result = await getLeagueHomeData('lg', false, '2027');
    if (!('ok' in result)) throw new Error('expected data');
    const avg = result.defaultBoards.batting.find((b) => b.def.key === 'avg')!;
    expect(avg.rows.map((r) => r.id)).toEqual(['t1']);
    expect(JSON.stringify(result.defaultBoards)).not.toContain('qualifierMin');
  });

  it("should show a team page the player's line for that team only", async () => {
    const result = await getTeamStatPageData('lg', 'owls', true, '2027');
    if (!('ok' in result)) throw new Error('expected data');
    const playerRead = mockCalls.find((c) => c.table === 'league_player_stat_snapshot');
    expect(playerRead?.eq).toEqual({ league_id: 'L1', season: '2027', source: 'live', scope: 'team', team_id: 'owls' });
    expect(result.players).toHaveLength(1);
    expect(result.players[0]).toMatchObject({ playerId: 't1', plateAppearances: 12 });
  });

  it('should report a failed season lookup on the team page rather than say the team is missing', async () => {
    mockRpcFails = true;
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(getTeamStatPageData('lg', 'owls', true, '2027')).rejects.toThrow('Failed to load team');
  });
});
