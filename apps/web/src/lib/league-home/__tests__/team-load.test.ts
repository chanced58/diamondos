import {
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
    { team_id: null, wins: 9, losses: 1, win_pct: 0.9 }, // external opponent row — excluded
  ];
  it('ranks a team among platform teams by wins (1-based)', () => {
    expect(computeTeamRank(standings, 't2')).toEqual({ rank: 1, total: 3 });
    expect(computeTeamRank(standings, 't1')).toEqual({ rank: 2, total: 3 });
    expect(computeTeamRank(standings, 't3')).toEqual({ rank: 3, total: 3 });
  });
  it('returns null rank when the team is absent', () => {
    expect(computeTeamRank(standings, 'tX')).toEqual({ rank: null, total: 3 });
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
