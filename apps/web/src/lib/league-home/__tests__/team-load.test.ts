import { fakeDb, type FakeCall, type FakeResult } from '../../services/__tests__/fake-db';

jest.mock('server-only', () => ({}));
let mockDb: ReturnType<typeof fakeDb>;
jest.mock('@supabase/supabase-js', () => ({ createClient: () => mockDb.db }));
const mockLeagueTeams = jest.fn();
jest.mock('../league-teams', () => ({ loadLeagueTeams: (...a: unknown[]) => mockLeagueTeams(...a) }));

const mockSponsors = jest.fn();
jest.mock('../promotions', () => ({ loadTeamSponsorAds: (...a: unknown[]) => mockSponsors(...a) }));

import {
  getTeamStatPageData,
  getTeamMeta,
  teamPageHasContent,
  teamHref,
  computeTeamRank,
  toTeamPlayerRows,
  teamIdByName,
  buildTeamStatList,
} from '../team-load';

describe('teamHref', () => {
  it('builds a season-scoped team URL', () => {
    expect(teamHref('acme', 't1', '2026')).toBe('/l/acme/team/t1?season=2026');
  });
  it('omits the season param when no season is given', () => {
    expect(teamHref('acme', 't1')).toBe('/l/acme/team/t1');
  });
  it('encodes season values with spaces', () => {
    expect(teamHref('acme', 't1', 'Spring 2026')).toBe('/l/acme/team/t1?season=Spring%202026');
  });
});

describe('computeTeamRank', () => {
  const standings = [
    { team_id: 't1', wins: 6, losses: 4, win_pct: 0.6 },
    { team_id: 't2', wins: 8, losses: 2, win_pct: 0.8 },
    { team_id: 't3', wins: 4, losses: 6, win_pct: 0.4 },
    { team_id: null, wins: 9, losses: 1, win_pct: 0.9 }, // no team key at all — excluded
  ];
  it('ranks a team among keyed teams by wins (1-based)', () => {
    expect(computeTeamRank(standings, 't2')).toEqual({ rank: 1, total: 3 });
    expect(computeTeamRank(standings, 't1')).toEqual({ rank: 2, total: 3 });
    expect(computeTeamRank(standings, 't3')).toEqual({ rank: 3, total: 3 });
  });
  it('returns null rank when the team is absent', () => {
    expect(computeTeamRank(standings, 'tX')).toEqual({ rank: null, total: 3 });
  });
  it('ranks a league-owned team among all rows and moves app teams below it down', () => {
    const rows = [
      ...standings.slice(0, 3),
      { team_id: null, opponent_team_id: 'o1', wins: 7, losses: 3, win_pct: 0.7 },
    ];
    expect(computeTeamRank(rows, 'o1')).toEqual({ rank: 2, total: 4 });
    expect(computeTeamRank(rows, 't1')).toEqual({ rank: 3, total: 4 });
  });
  it('ranks more wins ahead of a better win_pct', () => {
    const rows = [
      { team_id: 'few', wins: 3, losses: 0, win_pct: 1 },
      { team_id: 'many', wins: 5, losses: 4, win_pct: 5 / 9 },
    ];
    expect(computeTeamRank(rows, 'many')).toEqual({ rank: 1, total: 2 });
  });
  it('breaks a wins tie by win_pct, then fewer losses', () => {
    const rows = [
      { team_id: 'tie', wins: 4, losses: 3, ties: 1, win_pct: 0.5 },
      { team_id: 'loss', wins: 4, losses: 4, win_pct: 0.5 },
      { team_id: 'pct', wins: 4, losses: 2, win_pct: 4 / 6 },
    ];
    expect(['pct', 'tie', 'loss'].map((id) => computeTeamRank(rows, id).rank)).toEqual([1, 2, 3]);
  });
  it('breaks full ties deterministically by team_id regardless of row order', () => {
    const tied = [
      { team_id: 'tb', wins: 5, losses: 5, win_pct: 0.5 },
      { team_id: 'ta', wins: 5, losses: 5, win_pct: 0.5 },
    ];
    const reversed = [...tied].reverse();
    // 'ta' sorts before 'tb' on the team_id tie-break, so its rank is stable (1)
    // whichever order the rows arrive in.
    expect(computeTeamRank(tied, 'ta')).toEqual({ rank: 1, total: 2 });
    expect(computeTeamRank(reversed, 'ta')).toEqual({ rank: 1, total: 2 });
    expect(computeTeamRank(tied, 'tb')).toEqual({ rank: 2, total: 2 });
  });
});

describe('computeTeamRank name tie-break', () => {
  it('orders full ties by team name, not team_id', () => {
    const tied = [
      { team_id: 'z', team_name: 'Alpha', wins: 5, losses: 5, win_pct: 0.5 },
      { team_id: 'a', team_name: 'Beta', wins: 5, losses: 5, win_pct: 0.5 },
    ];
    expect(computeTeamRank(tied, 'z')).toEqual({ rank: 1, total: 2 });
    expect(computeTeamRank([...tied].reverse(), 'a')).toEqual({ rank: 2, total: 2 });
  });
});

describe('toTeamPlayerRows', () => {
  const snap = [
    { player_id: 'p1', first_name: 'Alex', last_name: 'Ramirez', public_opt_out: false, stats: { avg: 0.35 }, plate_appearances: 30, innings_pitched_outs: 0 },
    { player_id: 'p2', first_name: 'Sam', last_name: 'Lee', public_opt_out: true, stats: { avg: 0.4 }, plate_appearances: 25, innings_pitched_outs: 0 },
    { player_id: 'p3', first_name: 'Pat', last_name: 'Kim', public_opt_out: true, stats: { era: 2.1 }, plate_appearances: 0, innings_pitched_outs: 18 },
  ];
  it('masks names and flags opt-out for public viewers', () => {
    const rows = toTeamPlayerRows(snap, false);
    expect(rows.find((r) => r.playerId === 'p1')).toMatchObject({ name: 'Alex R.', optedOut: false });
    expect(rows.find((r) => r.playerId === 'p2')).toMatchObject({ name: 'Sam L.', optedOut: true });
  });
  it('shows full names and never flags opt-out for authed viewers', () => {
    const rows = toTeamPlayerRows(snap, true);
    expect(rows.find((r) => r.playerId === 'p2')).toMatchObject({ name: 'Sam Lee', optedOut: false });
  });
  it('blanks all numeric data for opted-out public rows but keeps the pitched flag', () => {
    const rows = toTeamPlayerRows(snap, false);
    expect(rows.find((r) => r.playerId === 'p3')).toMatchObject({
      optedOut: true,
      pitched: true,
      plateAppearances: null,
      inningsPitchedOuts: null,
      stats: null,
    });
    expect(rows.find((r) => r.playerId === 'p2')).toMatchObject({ pitched: false, plateAppearances: null });
  });
  it('keeps full numeric data (and pitched) for authed viewers', () => {
    const rows = toTeamPlayerRows(snap, true);
    expect(rows.find((r) => r.playerId === 'p3')).toMatchObject({
      optedOut: false,
      pitched: true,
      inningsPitchedOuts: 18,
      stats: { era: 2.1 },
    });
    expect(rows.find((r) => r.playerId === 'p1')).toMatchObject({ pitched: false, plateAppearances: 30 });
  });
});

describe('teamIdByName', () => {
  it('maps folded team names to ids, skipping null-id rows', () => {
    const map = teamIdByName([
      { team_id: 't1', team_name: '  Reds ', wins: 0, losses: 0, win_pct: 0 },
      { team_id: null, team_name: 'Outsiders', wins: 0, losses: 0, win_pct: 0 },
    ]);
    expect(map.get('reds')).toBe('t1');
    expect(map.has('outsiders')).toBe(false);
  });
});

describe('buildTeamStatList', () => {
  it('produces formatted team-group stats in catalog order', () => {
    const list = buildTeamStatList({ teamAvg: 0.301, teamEra: 3.5, runsScored: 88, runDiff: 12 });
    expect(list.map((s) => s.label)).toEqual(['Team AVG', 'Team ERA', 'Runs Scored', 'Run Diff']);
    expect(list[0].display).toBe('.301');
    expect(list[1].display).toBe('3.50');
    expect(list[2].display).toBe('88');
    expect(list[3].display).toBe('12');
  });
});

describe('team page loader', () => {
  const LEAGUE = { id: 'L1', name: 'Valley', slug: 'valley', visibility: 'public', home_theme: null, current_season: '2026' };
  const seasons = [{ season: '2026', has_live_play: true, has_import: false }];
  const standing = (extra: Record<string, unknown>) => ({
    league_id: 'L1', season: '2026', source: 'live', team_id: null, opponent_team_id: null, division_id: null,
    team_name: 'X', wins: 3, losses: 1, ties: 0, win_pct: 0.75, runs_for: 10, runs_against: 5, ...extra,
  });
  const player = { player_id: 'p1', first_name: 'Ann', last_name: 'Lee', public_opt_out: false, stats: {}, plate_appearances: 5, innings_pitched_outs: 0 };
  const app = { id: 'T1', kind: 'team', name: 'Huskies', logoUrl: null, divisionId: null, isActiveMember: true };
  const owned = { id: 'O1', kind: 'opponent_team', name: 'Aces', logoUrl: 'a.png', divisionId: null, isActiveMember: true };

  beforeEach(() => mockSponsors.mockReset().mockResolvedValue({ sponsorAds: null, promotionsChangeAt: null }));

  function setup(extra: Record<string, FakeResult | ((c: FakeCall) => FakeResult)> = {}) {
    mockDb = fakeDb({
      'leagues.select': { data: LEAGUE },
      'rpc.league_snapshot_seasons': { data: seasons },
      'league_standings_snapshot.select': { data: [] },
      'league_team_stat_snapshot.select': { data: null },
      'league_player_stat_snapshot.select': { data: [] },
      'opponent_teams.select': { data: { stats_visible: true } },
      'teams.select': { data: { sponsor_ads_display: 'constant' } },
      ...extra,
    });
    return mockDb;
  }

  it('shows a league-owned team from its own rows, ranked with the rest', async () => {
    mockLeagueTeams.mockResolvedValue([app, owned]);
    const { calls } = setup({
      'league_standings_snapshot.select': {
        data: [standing({ team_id: 'T1', wins: 1, win_pct: 0.5 }), standing({ opponent_team_id: 'O1', team_name: 'Aces' })],
      },
      'league_player_stat_snapshot.select': { data: [player] },
    });
    const data = await getTeamStatPageData('valley', 'O1', true);
    expect(data).toMatchObject({
      ok: true, kind: 'opponent_team', statsShown: true, hasGames: true,
      team: { id: 'O1', name: 'Aces', logoUrl: 'a.png' }, rank: { rank: 1, total: 2 },
    });
    if (!('ok' in data)) throw new Error('not ok');
    expect(data.players).toHaveLength(1);
    expect(calls.find((c) => c.table === 'league_player_stat_snapshot')?.filters).toMatchObject({ opponent_team_id: 'O1' });
  });

  it('never reads or returns stat rows of a league-owned team with stats hidden', async () => {
    mockLeagueTeams.mockResolvedValue([owned]);
    const { calls } = setup({
      'opponent_teams.select': { data: { stats_visible: false } },
      'league_standings_snapshot.select': { data: [standing({ opponent_team_id: 'O1', team_name: 'Aces' })] },
      'league_team_stat_snapshot.select': { data: { stats: { teamAvg: 0.3 } } },
      'league_player_stat_snapshot.select': { data: [player] },
    });
    const data = await getTeamStatPageData('valley', 'O1', true);
    expect(data).toMatchObject({ ok: true, statsShown: false, teamStats: [], players: [] });
    expect(calls.some((c) => c.table === 'league_team_stat_snapshot' || c.table === 'league_player_stat_snapshot')).toBe(false);
  });

  it('shows the stats of a league-owned team with stats visible', async () => {
    mockLeagueTeams.mockResolvedValue([owned]);
    setup({
      'league_standings_snapshot.select': { data: [standing({ opponent_team_id: 'O1' })] },
      'league_team_stat_snapshot.select': { data: { stats: { teamAvg: 0.3 } } },
      'league_player_stat_snapshot.select': { data: [player] },
    });
    const data = await getTeamStatPageData('valley', 'O1', true);
    if (!('ok' in data)) throw new Error('not ok');
    expect(data.teamStats.length).toBeGreaterThan(0);
    expect(data.players).toHaveLength(1);
  });

  it('returns no team stats when the snapshot has no team-stat row, keeping the record', async () => {
    mockLeagueTeams.mockResolvedValue([owned]);
    setup({
      'league_standings_snapshot.select': { data: [standing({ opponent_team_id: 'O1' })] },
      'league_team_stat_snapshot.select': { data: null },
    });
    const data = await getTeamStatPageData('valley', 'O1', true);
    expect(data).toMatchObject({ ok: true, statsShown: true, hasGames: true, teamStats: [], players: [] });
  });

  it('shows an active member with no rows this season as 0-0 instead of 404', async () => {
    mockLeagueTeams.mockResolvedValue([app]);
    setup();
    const data = await getTeamStatPageData('valley', 'T1', true);
    expect(data).toMatchObject({
      ok: true, kind: 'team', hasGames: false, statsShown: true,
      record: { wins: 0, losses: 0, ties: 0 }, team: { name: 'Huskies' },
    });
  });

  it("falls back to the member's division for a 0-0 team with no standings row", async () => {
    mockLeagueTeams.mockResolvedValue([{ ...app, divisionId: 'D1' }]);
    const { calls } = setup({ 'league_divisions.select': { data: { name: 'North' } } });
    expect(await getTeamStatPageData('valley', 'T1', true)).toMatchObject({ ok: true, divisionName: 'North' });
    expect(calls.find((c) => c.table === 'league_divisions')?.filters).toMatchObject({ id: 'D1' });
  });

  it("loads sponsors with the owner's own display, even for a league-owned team with stats hidden", async () => {
    const block = { display: 'slideshow', items: [{ id: 's1', sponsorName: 'Joe', imageUrl: 'u', linkUrl: null }] };
    mockSponsors.mockResolvedValue({ sponsorAds: block, promotionsChangeAt: '2027-05-02T07:00:00.000Z' });
    mockLeagueTeams.mockResolvedValue([owned]);
    setup({ 'opponent_teams.select': { data: { stats_visible: false, sponsor_ads_display: 'slideshow' } } });
    const data = await getTeamStatPageData('valley', 'O1', true);
    expect(data).toMatchObject({ ok: true, statsShown: false, sponsorAds: block, promotionsChangeAt: '2027-05-02T07:00:00.000Z' });
    expect(mockSponsors).toHaveBeenCalledWith(expect.anything(), { kind: 'opponent_team', id: 'O1' }, 'slideshow', expect.any(Date));

    mockLeagueTeams.mockResolvedValue([app]);
    setup();
    await getTeamStatPageData('valley', 'T1', true);
    expect(mockSponsors).toHaveBeenLastCalledWith(expect.anything(), { kind: 'team', id: 'T1' }, 'constant', expect.any(Date));
  });

  it('counts imported player lines as content even with no standings games', () => {
    expect(teamPageHasContent(false, 3)).toBe(true);
    expect(teamPageHasContent(false, 0)).toBe(false);
    expect(teamPageHasContent(true, 0)).toBe(true);
  });

  it('shows a team that left the league for a season it has a row in', async () => {
    mockLeagueTeams.mockResolvedValue([{ ...app, isActiveMember: false }]);
    setup({ 'league_standings_snapshot.select': { data: [standing({ team_id: 'T1' })] } });
    expect(await getTeamStatPageData('valley', 'T1', true)).toMatchObject({ ok: true, hasGames: true });
  });

  it('answers not found for a team of another league or a historical team', async () => {
    mockLeagueTeams.mockResolvedValue([app, owned]);
    setup();
    expect(await getTeamStatPageData('valley', 'OTHER-LEAGUE-TEAM', true)).toEqual({ notFound: true });
    expect(await getTeamStatPageData('valley', 'HIST', true)).toEqual({ notFound: true });
  });

  it("does not reveal another league's team name in the page metadata", async () => {
    mockLeagueTeams.mockResolvedValue([app]);
    const { calls } = setup();
    const meta = await getTeamMeta('valley', 'OTHER-LEAGUE-TEAM');
    expect(meta?.teamName).toBe('Team');
    expect(calls.some((c) => c.table === 'teams' || c.table === 'opponent_teams')).toBe(false);
    expect((await getTeamMeta('valley', 'T1'))?.teamName).toBe('Huskies');
  });
});
