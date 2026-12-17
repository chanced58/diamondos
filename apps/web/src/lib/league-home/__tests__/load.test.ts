import {
  toLeaderRows,
  resolveVisibility,
  isOursRow,
  mapRecentGame,
  mapUpcomingGame,
  groupBoardsByCategory,
  boardIsRecorded,
  type LeaderBoardResult,
} from '../load';
import { qualifierBasisFor } from '../league-context';
import { buildLeaderboard, getStatDef, type StatKey } from '@baseball/shared';

const noMins = () => ({ paMin: 0, ipOutsMin: 0 });

describe('league-owned team links', () => {
  const snap = (opponent_team_id: string) => ({
    player_id: 'p', first_name: 'A', last_name: 'B', public_opt_out: false, team_id: null, opponent_team_id,
    team_name: 'T', stats: { avg: 0.3 }, plate_appearances: 30, innings_pitched_outs: 0,
  });

  it('links a leaderboard row of a league-owned team and not a historical one', () => {
    const owned = new Set(['ot1']);
    expect(toLeaderRows([snap('ot1')], 'avg', true, noMins, owned)[0].teamId).toBe('ot1');
    expect(toLeaderRows([snap('hist')], 'avg', true, noMins, owned)[0].teamId).toBeUndefined();
  });

  it('carries the opponent id of a recent game only when the opponent is league-owned', () => {
    const game = { id: 'g', opponent_name: 'Wolves', home_score: 2, away_score: 1, location_type: 'home', opponent_team_id: 'ot1' };
    expect(mapRecentGame(game, 'Reds', 'r', new Set(['ot1'])).opponent_team_id).toBe('ot1');
    expect(mapRecentGame(game, 'Reds', 'r', new Set()).opponent_team_id).toBeUndefined();
  });
});

describe('league-home load helpers', () => {
  it("stamps each row's own minimum: PA for batting rate stats, IP outs for pitching, none for counting stats", () => {
    const snap = [
      { player_id: 'p5', first_name: 'Max', last_name: 'Ortiz', public_opt_out: false, team_id: 'reds', opponent_team_id: null, team_name: 'Reds', stats: { avg: 0.3, era: 3, homeRuns: 1 }, plate_appearances: 40, innings_pitched_outs: 21 },
    ];
    const minsFor = jest.fn(() => ({ paMin: 12, ipOutsMin: 9 }));
    expect(toLeaderRows(snap, 'avg', true, minsFor)[0].qualifierMin).toBe(12);
    expect(toLeaderRows(snap, 'era', true, minsFor)[0].qualifierMin).toBe(9);
    expect(toLeaderRows(snap, 'homeRuns', true, minsFor)[0].qualifierMin).toBe(0);
    expect(minsFor).toHaveBeenCalledWith(expect.objectContaining({ team_id: 'reds', opponent_team_id: null }));
  });

  it('gives public and signed-in viewers the same minimums when a high-PA player opted out', () => {
    const snap = [
      { player_id: 'hi', first_name: 'Opt', last_name: 'Out', public_opt_out: true, team_id: 'reds', opponent_team_id: null, team_name: 'Reds', stats: { avg: 0.5 }, plate_appearances: 60, innings_pitched_outs: 0 },
      { player_id: 'mid', first_name: 'Mid', last_name: 'Lee', public_opt_out: false, team_id: 'reds', opponent_team_id: null, team_name: 'Reds', stats: { avg: 0.3 }, plate_appearances: 30, innings_pitched_outs: 0 },
      { player_id: 'lo', first_name: 'Low', last_name: 'Kim', public_opt_out: false, team_id: 'reds', opponent_team_id: null, team_name: 'Reds', stats: { avg: 0.2 }, plate_appearances: 5, innings_pitched_outs: 0 },
    ];
    const standings = [{ team_id: 'reds', opponent_team_id: null, wins: 5, losses: 0, ties: 0 }];
    const { minsFor } = qualifierBasisFor({
      gameStandings: standings, allStandings: standings, players: snap, leaderConfigRaw: {}, level: null,
    });
    const pub = toLeaderRows(snap, 'avg', false, minsFor);
    const authed = toLeaderRows(snap, 'avg', true, minsFor).filter((r) => r.id !== 'hi');
    expect(pub.map((r) => r.qualifierMin)).toEqual(authed.map((r) => r.qualifierMin));
    expect(pub.find((r) => r.id === 'mid')?.qualifierMin).toBe(30); // ceil(0.4 × 3) = 2nd of all three
  });

  it('masks names for public viewers and excludes opted-out players', () => {
    const snap = [
      { player_id: 'p1', first_name: 'Alex', last_name: 'Ramirez', public_opt_out: false, team_id: 'reds', opponent_team_id: null, team_name: 'Reds', stats: { avg: 0.35 }, plate_appearances: 30, innings_pitched_outs: 0 },
      { player_id: 'p2', first_name: 'Sam', last_name: 'Lee', public_opt_out: true, team_id: 'jays', opponent_team_id: null, team_name: 'Jays', stats: { avg: 0.4 }, plate_appearances: 30, innings_pitched_outs: 0 },
    ];
    const rows = toLeaderRows(snap, 'avg', false, noMins);
    expect(rows).toHaveLength(1);
    expect(rows[0].name).toBe('Alex R.');
  });

  it('shows full names to authed members and keeps opted-out players', () => {
    const snap = [
      { player_id: 'p2', first_name: 'Sam', last_name: 'Lee', public_opt_out: true, team_id: 'jays', opponent_team_id: null, team_name: 'Jays', stats: { avg: 0.4 }, plate_appearances: 30, innings_pitched_outs: 0 },
    ];
    const rows = toLeaderRows(snap, 'avg', true, noMins);
    expect(rows[0].name).toBe('Sam Lee');
  });

  it('reads the ip qualifier from innings_pitched_outs for pitching stats', () => {
    const snap = [
      { player_id: 'p3', first_name: 'Pat', last_name: 'Kim', public_opt_out: false, team_id: 'reds', opponent_team_id: null, team_name: 'Reds', stats: { era: 2.5 }, plate_appearances: 0, innings_pitched_outs: 21 },
    ];
    const rows = toLeaderRows(snap, 'era', true, noMins);
    expect(rows[0].qualifierValue).toBe(21);
    expect(rows[0].value).toBe(2.5);
  });

  it('toLeaderRows sets activity from innings_pitched_outs for pitching stats and plate_appearances otherwise', () => {
    const snap = [
      { player_id: 'p4', first_name: 'Lee', last_name: 'Cho', public_opt_out: false, team_id: 'reds', opponent_team_id: null, team_name: 'Reds', stats: { era: 2.5, strikeoutsP: 4, homeRuns: 2 }, plate_appearances: 40, innings_pitched_outs: 21 },
    ];
    expect(toLeaderRows(snap, 'era', true, noMins)[0].activity).toBe(21);
    expect(toLeaderRows(snap, 'strikeoutsP', true, noMins)[0].activity).toBe(21);
    expect(toLeaderRows(snap, 'homeRuns', true, noMins)[0].activity).toBe(40);
  });

  it('should rank extra-base hits, innings pitched and K/BB from the recorded counts', () => {
    const snap = [
      { player_id: 'p6', first_name: 'Ana', last_name: 'Diaz', public_opt_out: false, team_id: 'reds', opponent_team_id: null, team_name: 'Reds', stats: { extraBaseHits: 7, pitchingStrikeouts: 30, walksAllowed: 10, inningsPitchedOuts: 61 }, plate_appearances: 40, innings_pitched_outs: 61 },
    ];
    expect(toLeaderRows(snap, 'extraBaseHits', true, noMins)[0].value).toBe(7);
    expect(toLeaderRows(snap, 'inningsPitched', true, noMins)[0].value).toBe(61);
    expect(toLeaderRows(snap, 'strikeoutWalkRatio', true, noMins)[0]).toMatchObject({ value: 3, qualifierValue: 61, activity: 61 });
  });

  it('should leave off the board a line that does not record the stat', () => {
    const snap = [
      { player_id: 'w1', first_name: 'Wes', last_name: 'Ng', public_opt_out: false, team_id: 'reds', opponent_team_id: null, team_name: 'Reds', stats: { wins: 4, pitchingStrikeouts: 9, walksAllowed: 0, inningsPitchedOuts: 30 }, plate_appearances: 0, innings_pitched_outs: 30 },
      { player_id: 'w2', first_name: 'Abe', last_name: 'Fox', public_opt_out: false, team_id: 'reds', opponent_team_id: null, team_name: 'Reds', stats: { strikeoutsP: 3, inningsPitchedOuts: 9 }, plate_appearances: 0, innings_pitched_outs: 9 },
    ];
    expect(toLeaderRows(snap, 'wins', true, noMins).map((r) => r.id)).toEqual(['w1']);
    // No walks: no K/BB to rank.
    expect(toLeaderRows(snap, 'strikeoutWalkRatio', true, noMins)).toEqual([]);
  });

  it('should leave a partial innings total off the IP board', () => {
    const snap = [
      { player_id: 'i1', first_name: 'Ida', last_name: 'Moe', public_opt_out: false, team_id: 'reds', opponent_team_id: null, team_name: 'Reds', stats: { strikeoutsP: 3 }, plate_appearances: 0, innings_pitched_outs: 12 },
    ];
    expect(toLeaderRows(snap, 'inningsPitched', true, noMins)).toEqual([]);
  });

  it('should rank a recorded SB or W without plate appearances or innings', () => {
    const snap = [
      { player_id: 'r1', first_name: 'Run', last_name: 'Ner', public_opt_out: false, team_id: 'reds', opponent_team_id: null, team_name: 'Reds', stats: { stolenBases: 2, wins: 4 }, plate_appearances: 0, innings_pitched_outs: 0 },
    ];
    for (const key of ['stolenBases', 'wins'] as const) {
      const def = getStatDef(key);
      expect(buildLeaderboard(toLeaderRows(snap, key, true, noMins), def, { minQualifier: 0, limit: 10 }).map((r) => r.value)).toEqual([key === 'wins' ? 4 : 2]);
    }
  });

  it('should keep a counting board free of lines with no playing time and nothing recorded', () => {
    const snap = [
      { player_id: 'z1', first_name: 'Zed', last_name: 'Oh', public_opt_out: false, team_id: 'reds', opponent_team_id: null, team_name: 'Reds', stats: { stolenBases: 0 }, plate_appearances: 0, innings_pitched_outs: 0 },
    ];
    expect(buildLeaderboard(toLeaderRows(snap, 'stolenBases', true, noMins), getStatDef('stolenBases'), { minQualifier: 0, limit: 10 })).toEqual([]);
  });

  it('should hide a board whose optional stat no line records, and keep every other board', () => {
    const live = [{ stats: { avg: 0.3, stolenBases: 0, pitchingStrikeouts: 4, walksAllowed: 2, inningsPitchedOuts: 9, extraBaseHits: 1 } }];
    expect(boardIsRecorded(getStatDef('wins'), live)).toBe(false);
    expect(boardIsRecorded(getStatDef('stolenBases'), live)).toBe(true);
    expect(boardIsRecorded(getStatDef('strikeoutWalkRatio'), live)).toBe(true);
    expect(boardIsRecorded(getStatDef('inningsPitched'), live)).toBe(true);
    expect(boardIsRecorded(getStatDef('extraBaseHits'), live)).toBe(true);
    // Lines from before the counts were written: XBH, IP and K/BB wait for the rebuild.
    const old = [{ stats: { avg: 0.3, doubles: 2, strikeoutsP: 4, walksAllowed: 2 } }];
    expect(boardIsRecorded(getStatDef('extraBaseHits'), old)).toBe(false);
    expect(boardIsRecorded(getStatDef('inningsPitched'), old)).toBe(false);
    expect(boardIsRecorded(getStatDef('strikeoutWalkRatio'), old)).toBe(false);
    expect(boardIsRecorded(getStatDef('avg'), [])).toBe(true);
    expect(boardIsRecorded(getStatDef('teamEra'), [])).toBe(true);
  });

  it('resolveVisibility blocks anon on signed_in leagues', () => {
    expect(resolveVisibility('signed_in', false)).toBe('blocked');
    expect(resolveVisibility('signed_in', true)).toBe('ok');
    expect(resolveVisibility('public', false)).toBe('ok');
  });
});

describe('isOursRow', () => {
  const playerStat = getStatDef('avg'); // subject: 'player'
  const teamStat = getStatDef('teamAvg'); // subject: 'team'

  it('never marks rows when there is no active-team ref (public/unauthed)', () => {
    expect(isOursRow(playerStat, { id: 'p1', teamName: 'Reds' }, null)).toBe(false);
    expect(isOursRow(teamStat, { id: 't1' }, null)).toBe(false);
  });

  it('matches player rows on team name, ignoring case and surrounding whitespace', () => {
    const ref = { id: 't1', name: '  Reds ' };
    expect(isOursRow(playerStat, { id: 'p1', teamName: 'reds' }, ref)).toBe(true);
    expect(isOursRow(playerStat, { id: 'p2', teamName: 'Jays' }, ref)).toBe(false);
    expect(isOursRow(playerStat, { id: 'p3' }, ref)).toBe(false); // no teamName
  });

  it('matches team rows on id, not name', () => {
    const ref = { id: 't1', name: 'Reds' };
    expect(isOursRow(teamStat, { id: 't1' }, ref)).toBe(true);
    expect(isOursRow(teamStat, { id: 't2' }, ref)).toBe(false);
  });
});

describe('mapRecentGame', () => {
  const base = { id: 'g1', opponent_name: 'Jays', neutral_home_team: null };

  it('reads our score from the home side and credits a win when we are home', () => {
    const g = { ...base, home_score: 7, away_score: 3, location_type: 'home' };
    expect(mapRecentGame(g, 'Reds', 't1')).toEqual({
      id: 'g1', team: 'Reds', team_id: 't1', opponent: 'Jays', ourScore: 7, theirScore: 3, result: 'W',
    });
  });

  it('flips to the away side and records a loss when we are away', () => {
    const g = { ...base, home_score: 7, away_score: 3, location_type: 'away' };
    const out = mapRecentGame(g, 'Reds', 't1');
    expect(out.ourScore).toBe(3);
    expect(out.theirScore).toBe(7);
    expect(out.result).toBe('L');
  });

  it('records a tie on equal scores', () => {
    const g = { ...base, home_score: 4, away_score: 4, location_type: 'home' };
    expect(mapRecentGame(g, 'Reds', 't1').result).toBe('T');
  });

  it('mapRecentGame carries the team id through', () => {
    const g = { id: 'g1', opponent_name: 'Foes', home_score: 5, away_score: 2, location_type: 'home', neutral_home_team: null };
    expect(mapRecentGame(g, 'Reds', 't1')).toMatchObject({ team_id: 't1', result: 'W' });
  });
});

describe('groupBoardsByCategory', () => {
  const mk = (key: StatKey): LeaderBoardResult => ({
    def: getStatDef(key),
    label: getStatDef(key).label,
    rows: [],
  });

  it('routes each board into the tab named by its StatDef.group', () => {
    const grouped = groupBoardsByCategory([mk('avg'), mk('era'), mk('teamAvg'), mk('qabPct'), mk('doubles')]);
    expect(grouped.batting.map((b) => b.def.key)).toEqual(['avg']);
    expect(grouped.pitching.map((b) => b.def.key)).toEqual(['era']);
    expect(grouped.team.map((b) => b.def.key)).toEqual(['teamAvg']);
    // qabPct + doubles are both group 'special'
    expect(grouped.special.map((b) => b.def.key)).toEqual(['qabPct', 'doubles']);
  });

  it('preserves input order within a group', () => {
    const grouped = groupBoardsByCategory([mk('ops'), mk('avg'), mk('obp')]);
    expect(grouped.batting.map((b) => b.def.key)).toEqual(['ops', 'avg', 'obp']);
  });
});

describe('mapUpcomingGame', () => {
  const g = { id: 'g1', team_id: 't1', opponent_name: 'Aces', opponent_team_id: 'ot1', scheduled_at: '2027-05-01T18:00:00Z', time_zone: 'UTC' };

  it('keeps the label and carries a league-owned opponent id and name', () => {
    const out = mapUpcomingGame(g, 'Reds', new Set(['ot1']));
    expect(out).toMatchObject({ id: 'g1', opponent: 'Aces', opponent_team_id: 'ot1' });
    expect(out.label).toContain('Reds vs Aces');
    expect(out.when).toBeTruthy();
    expect(out.label).toBe(`Reds vs Aces — ${out.when}`);
  });

  it('leaves an external or unknown opponent without an id', () => {
    expect(mapUpcomingGame(g, 'Reds', new Set()).opponent_team_id).toBeUndefined();
    expect(mapUpcomingGame({ ...g, opponent_team_id: null }, 'Reds', new Set(['ot1'])).opponent_team_id).toBeUndefined();
  });
});
