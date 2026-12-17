/**
 * The league home for a league that schedules its own games, against a fake
 * Supabase client: recent and upcoming come from league_games, one row per game.
 */
import { mockColumn } from './mock-snapshot-seasons';

type Row = Record<string, unknown>;

const mockTables: Record<string, Row[]> = {};

function mockBuilder(table: string) {
  const eq: Record<string, unknown> = {};
  const gte: Record<string, string> = {};
  const inList: Record<string, unknown[]> = {};
  let single = false;
  let head = false;
  let sortDir: 'asc' | 'desc' | null = null;
  let max = Infinity;
  let offset = 0;
  const result = () => {
    let rows = (mockTables[table] ?? [])
      .filter((r) => Object.entries(eq).every(([k, v]) => mockColumn(r, k) === v))
      .filter((r) => Object.entries(gte).every(([k, v]) => (r[k] as string) >= v))
      .filter((r) => Object.entries(inList).every(([k, v]) => v.includes(r[k])));
    if (sortDir) {
      const dir = sortDir === 'asc' ? 1 : -1;
      rows = [...rows].sort((a, b) => String(a.scheduled_at).localeCompare(String(b.scheduled_at)) * dir);
    }
    const count = rows.length;
    rows = rows.slice(offset, offset + max);
    if (head) return { data: null, count, error: null };
    return single ? { data: rows[0] ?? null, error: null } : { data: rows, count, error: null };
  };
  const b = {
    select: (_cols?: string, opts?: { head?: boolean }) => ((head = !!opts?.head), b),
    eq: (col: string, val: unknown) => ((eq[col] = val), b),
    gte: (col: string, val: string) => ((gte[col] = val), b),
    in: (col: string, val: unknown[]) => ((inList[col] = val), b),
    is: () => b,
    // Only the games reads pass a direction; the player snapshot pager orders by id.
    order: (_col: string, o?: { ascending: boolean }) => (o && (sortDir = o.ascending ? 'asc' : 'desc'), b),
    limit: (n: number) => ((max = n), b),
    range: (from: number, to: number) => ((offset = from), (max = to - from + 1), b),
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
      jest.requireActual('./mock-snapshot-seasons').mockSnapshotSeasons(mockTables, args.p_league_id),
  }),
}));

import { getLeagueHomeData } from '../load';
import * as leagueTeams from '../league-teams';
import { reportError } from '@/lib/errors/report-error';

jest.mock('@/lib/errors/report-error', () => ({ reportError: jest.fn() }));

const LEAGUE = {
  id: 'L1', slug: 'lg', name: 'League', visibility: 'public', current_season: '2027',
  level: null, home_theme: {}, leader_config: {}, logo_url: null, schedules_games: true,
};

const standing = (team_id: string, team_name: string) => ({
  league_id: 'L1', season: '2027', team_id, team_name, opponent_team_id: null, division_id: null,
  wins: 3, losses: 3, ties: 0, win_pct: 0.5, runs_for: 0, runs_against: 0,
});

const leagueGame = (
  id: string,
  season: string,
  status: string,
  scheduled_at: string,
  home_game_id: string | null = null,
  runs: { home_runs: number | null; away_runs: number | null } = { home_runs: null, away_runs: null },
) => ({
  id, league_id: 'L1', season, status, scheduled_at, time_zone: 'America/Chicago',
  home_team_id: 'owls', away_team_id: 'hawks', home_game_id, ...runs,
});

const future = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
const past = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();

beforeEach(() => {
  for (const k of Object.keys(mockTables)) delete mockTables[k];
  mockTables.leagues = [LEAGUE];
  mockTables.league_standings_snapshot = [standing('hawks', 'Hawks'), standing('owls', 'Owls')];
  mockTables.teams = [{ id: 'owls', name: 'Owls' }, { id: 'hawks', name: 'Hawks' }];
  // The home row holds its own (overridden) book; the league game holds the result that counts.
  mockTables.games = [{ id: 'g-home', home_score: 1, away_score: 2 }];
  mockTables.league_games = [
    leagueGame('lg1', '2027', 'completed', past(3), 'g-home', { home_runs: 5, away_runs: 2 }),
    leagueGame('lg2', '2027', 'scheduled', future(2)),
    leagueGame('lg3', '2027', 'scheduled', past(1)),
    leagueGame('lg4', '2026', 'completed', past(300)),
    leagueGame('lg5', '2026', 'scheduled', future(5)),
  ];
});

async function load() {
  const data = await getLeagueHomeData('lg', false);
  if (!('ok' in data)) throw new Error('league did not load');
  return data;
}

describe('league home for a league that schedules its games', () => {
  it("should list each league game once with both teams and the score that counts, not the home row's", async () => {
    const data = await load();
    expect(data.leagueGames?.recent).toEqual([
      {
        id: 'lg1', homeTeamId: 'owls', homeName: 'Owls', awayTeamId: 'hawks', awayName: 'Hawks',
        homeRuns: 5, awayRuns: 2, scheduledAt: expect.any(String), timeZone: 'America/Chicago',
      },
    ]);
    expect(data.leagueGames?.upcoming.map((g) => g.id)).toEqual(['lg2']);
    expect(data.leagueGames?.upcoming[0]).toMatchObject({ homeName: 'Owls', awayName: 'Hawks' });
    expect(data.leagueGames?.upcoming[0]).not.toHaveProperty('homeRuns');
    expect(data.recent).toEqual([]);
    expect(data.upcoming).toEqual([]);
  });

  it('should list league-owned teams: a member with no games this season, not a past-season one', async () => {
    mockTables.league_members = [
      { league_id: 'L1', team_id: null, opponent_team_id: 'ot-new', division_id: null, is_active: true },
      { league_id: 'L1', team_id: null, opponent_team_id: 'ot-old', division_id: null, is_active: false },
    ];
    mockTables.opponent_teams = [
      { id: 'ot-new', league_id: 'L1', name: 'Wolves', logo_url: null, linked_team_id: null, is_historical: false },
      { id: 'ot-old', league_id: 'L1', name: 'Bears', logo_url: null, linked_team_id: null, is_historical: false },
    ];
    mockTables.league_standings_snapshot.push({ ...standing('ot-old', 'Bears'), season: '2026', team_id: null, opponent_team_id: 'ot-old' });
    const current = await load();
    expect(current.leagueOwnedIds.sort()).toEqual(['ot-new', 'ot-old']);
    expect(current.teams.map((t) => t.name)).toContain('Wolves');
    expect(current.teams.map((t) => t.name)).not.toContain('Bears');
    const past = await getLeagueHomeData('lg', false, '2026');
    if (!('ok' in past)) throw new Error('league did not load');
    expect(past.teams.map((t) => t.name)).toEqual(['Bears']);
  });

  it('should still load, with no teams or league-owned links, when reading the league teams fails', async () => {
    const spy = jest.spyOn(leagueTeams, 'loadLeagueTeams').mockRejectedValueOnce(new Error('boom'));
    const data = await load();
    expect(data.teams).toEqual([]);
    expect(data.leagueOwnedIds).toEqual([]);
    expect(data.standings).toHaveLength(2);
    expect(reportError).toHaveBeenCalledWith('league.teams', expect.any(Error), expect.anything());
    spy.mockRestore();
  });

  it('should only list the selected season', async () => {
    const data = await load();
    const ids = [...(data.leagueGames?.recent ?? []), ...(data.leagueGames?.upcoming ?? [])].map((g) => g.id);
    expect(ids).not.toContain('lg4');
    expect(ids).not.toContain('lg5');
  });

  it('should count completed league games without halving', async () => {
    mockTables.league_games.push(leagueGame('lg6', '2027', 'completed', past(5)));
    const data = await load();
    expect(data.counters.games).toBe(2);
  });

  it('should keep the platform-team path for leagues that do not schedule games', async () => {
    mockTables.leagues = [{ ...LEAGUE, schedules_games: false }];
    const data = await load();
    expect(data.leagueGames).toBeNull();
    // 6 W+L+T across both teams, halved.
    expect(data.counters.games).toBe(6);
  });

  it('should limit recent games to the selected season when teams create their games', async () => {
    mockTables.leagues = [{ ...LEAGUE, schedules_games: false }];
    mockTables.seasons = [
      { id: 's-hawks-2027', team_id: 'hawks', name: '2027' },
      { id: 's-hawks-2026', team_id: 'hawks', name: '2026' },
    ];
    mockTables.games = [
      { id: 'g-this', team_id: 'hawks', season_id: 's-hawks-2027', status: 'completed', opponent_name: 'Owls', home_score: 3, away_score: 1, location_type: 'home', scheduled_at: past(2) },
      { id: 'g-last', team_id: 'hawks', season_id: 's-hawks-2026', status: 'completed', opponent_name: 'Owls', home_score: 9, away_score: 0, location_type: 'home', scheduled_at: past(1) },
    ];
    const data = await load();
    expect(data.recent.map((g) => g.id)).toEqual(['g-this']);
    expect(data.isImported).toBe(false);
  });

  it('should show no games and imported rows for an imported season', async () => {
    mockTables.league_standings_snapshot.push(
      { ...standing('hawks', 'Hawks'), season: 'Summer 2009', source: 'import' },
      { ...standing('owls', 'Owls'), season: 'Summer 2009', source: 'import', wins: 9, win_pct: 0.75 },
    );
    const data = await getLeagueHomeData('lg', false, 'Summer 2009');
    if (!('ok' in data)) throw new Error('league did not load');
    expect(data.seasonOptions).toContainEqual({ season: 'Summer 2009', imported: true, current: false });
    expect(data.standings.map((r) => r.wins)).toEqual([9, 3]);
    expect(data.leagueGames).toBeNull();
    expect(data.recent).toEqual([]);
    expect(data.isImported).toBe(true);
  });

  it('should flag the current season before anything is in it', async () => {
    mockTables.leagues = [{ ...LEAGUE, current_season: '2028' }];
    const data = await load();
    expect(data.season).toBe('2028');
    expect(data.notStarted).toEqual({ latestPlayed: '2027' });
  });

  it('should leave the game count unknown for an imported season without team records', async () => {
    mockTables.league_player_stat_snapshot = [
      { league_id: 'L1', season: 'Summer 2009', source: 'import', scope: 'season', player_id: 'p1', first_name: 'A', last_name: 'B',
        public_opt_out: false, team_id: null, opponent_team_id: 'ot1', team_name: 'Old', stats: {}, plate_appearances: 4, innings_pitched_outs: 0 },
    ];
    const data = await getLeagueHomeData('lg', false, 'Summer 2009');
    if (!('ok' in data)) throw new Error('league did not load');
    expect(data.counters.games).toBeNull();
  });
});
