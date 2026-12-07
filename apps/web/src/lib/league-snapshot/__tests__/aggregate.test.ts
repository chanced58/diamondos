import { combinePlayerStats, standingRow, teamStatRow } from '../aggregate';

const reds = new Map([['p1', { teamId: 't1', teamName: 'Reds', firstName: 'A', lastName: 'B', optOut: false }]]);
const combineOne = (input: Partial<Parameters<typeof combinePlayerStats>[0]>) =>
  combinePlayerStats({
    batting: new Map(), pitching: new Map(), fielding: new Map(), teamOf: reds, leagueId: 'L', season: 'S', ...input,
  })[0];

describe('combinePlayerStats — counting stats', () => {
  it('should write batting counts from the batting line', () => {
    const row = combineOne({
      batting: new Map([['p1', {
        gamesAppeared: 3, atBats: 10, strikeouts: 2, hitByPitch: 1, sacrificeFlies: 1, sacrificeHits: 0, stolenBases: 4,
      }]]),
    });
    expect(row.stats).toMatchObject({
      battingGames: 3, atBats: 10, strikeoutsB: 2, hitByPitch: 1, sacrificeFlies: 1, sacrificeHits: 0, stolenBases: 4,
    });
  });

  it('should write pitching counts from the pitching line', () => {
    const row = combineOne({
      pitching: new Map([['p1', {
        gamesAppeared: 2, hitsAllowed: 5, runsAllowed: 3, earnedRunsAllowed: 2, walksAllowed: 1, inningsPitchedOuts: 9,
      }]]),
    });
    expect(row.stats).toMatchObject({ pitchingGames: 2, hitsAllowed: 5, runsAllowed: 3, earnedRunsAllowed: 2, walksAllowed: 1 });
    expect('wins' in row.stats).toBe(false);
    expect('homeRunsAllowed' in row.stats).toBe(false);
  });

  it('should omit batting count keys for a pitcher with no batting line', () => {
    const row = combineOne({ pitching: new Map([['p1', { gamesAppeared: 1, inningsPitchedOuts: 3 }]]) });
    // atBats is always written (the league stats AB column); the other batting counts are left out.
    expect(row.stats.atBats).toBe(0);
    expect('battingGames' in row.stats).toBe(false);
    expect('strikeoutsB' in row.stats).toBe(false);
    expect(row.stats.avg).toBe(0);
  });

  it('should write the XBH, pitching strikeout and IP counts for the leaders from game lines', () => {
    const row = combineOne({
      batting: new Map([['p1', { gamesAppeared: 2, doubles: 2, triples: 1, homeRuns: 1 }]]),
      pitching: new Map([['p1', { gamesAppeared: 1, strikeouts: 6, inningsPitchedOuts: 15 }]]),
    });
    expect(row.stats).toMatchObject({ extraBaseHits: 4, pitchingStrikeouts: 6, inningsPitchedOuts: 15 });
  });

  it('should leave XBH out when a part of it is unknown', () => {
    const row = combineOne({ batting: new Map([['p1', { gamesAppeared: 1, doubles: 2, homeRuns: 1 }]]) });
    expect('extraBaseHits' in row.stats).toBe(false);
  });

  it('should omit stolenBases when the batting line has none', () => {
    const row = combineOne({ batting: new Map([['p1', { gamesAppeared: 1, atBats: 3 }]]) });
    expect('stolenBases' in row.stats).toBe(false);
  });

  it('should take count keys only from the counts map when one is given', () => {
    const row = combineOne({
      batting: new Map([['p1', { gamesAppeared: 1, atBats: 10, strikeouts: 3 }]]),
      counts: new Map([['p1', { atBats: 7, wins: 2 }]]),
    });
    expect(row.stats).toMatchObject({ atBats: 7, wins: 2 });
    expect('strikeoutsB' in row.stats).toBe(false);
  });
});

describe('combinePlayerStats', () => {
  it('merges batting, pitching, fielding maps into one row per player keyed by stat-catalog fields', () => {
    const batting = new Map([
      [
        'p1',
        {
          playerId: 'p1', playerName: 'A B', avg: 0.333, homeRuns: 2, plateAppearances: 30, atBats: 26,
          hits: 10, doubles: 2, triples: 0, runs: 5, rbi: 7, walks: 4, obp: 0.4, slg: 0.5,
          ops: 0.9, qabPct: 0.5, hardHitPct: 0.3,
        },
      ],
    ]);
    const pitching = new Map([
      ['p1', { playerId: 'p1', era: 2.5, whip: 1.1, strikeouts: 12, inningsPitchedOuts: 21 }],
    ]);
    const fielding = new Map();
    const teamOf = new Map([
      ['p1', { teamId: 't1', teamName: 'Reds', firstName: 'A', lastName: 'B', optOut: false }],
    ]);

    const rows = combinePlayerStats({ batting, pitching, fielding, teamOf, leagueId: 'L', season: 'Spring 2026' });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      league_id: 'L', season: 'Spring 2026', player_id: 'p1', team_id: 't1',
      team_name: 'Reds', first_name: 'A', last_name: 'B', public_opt_out: false,
      plate_appearances: 30, innings_pitched_outs: 21,
    });
    expect(rows[0].stats).toMatchObject({ avg: 0.333, atBats: 26, homeRuns: 2, era: 2.5, whip: 1.1, strikeoutsP: 12 });
  });

  it('skips players with no team attribution', () => {
    const batting = new Map([['ghost', { hits: 1 }]]);
    const rows = combinePlayerStats({
      batting, pitching: new Map(), fielding: new Map(), teamOf: new Map(), leagueId: 'L', season: 'S',
    });
    expect(rows).toHaveLength(0);
  });

  it("should write an opponent team's player line under opponent_team_id", () => {
    const rows = combinePlayerStats({
      batting: new Map([['p1', { hits: 1 }]]),
      pitching: new Map(),
      fielding: new Map(),
      teamOf: new Map([['p1', { teamId: 'ot1', teamName: 'Old Team', firstName: 'A', lastName: 'B', optOut: false, isOpponentTeam: true }]]),
      leagueId: 'L',
      season: 'Summer 2009',
    });
    expect(rows[0]).toMatchObject({ team_id: null, opponent_team_id: 'ot1' });
  });
});

describe('teamStatRow', () => {
  const record = { wins: 1, losses: 0, ties: 0, runsFor: 5, runsAgainst: 2, winPct: 1 };
  const input = {
    leagueId: 'L', season: 'S', teamId: 't1', teamName: 'Hawks', record,
    batting: [{ hits: 3, atBats: 9 }],
    // 2 earned runs over one inning, split between two pitchers.
    pitching: [{ earnedRunsAllowed: 2, inningsPitchedOuts: 1 }, { earnedRunsAllowed: 0, inningsPitchedOuts: 2 }],
  };

  it('should calculate team ERA over 7 innings for a high-school league', () => {
    expect(teamStatRow({ ...input, statInnings: 7 }).stats.teamEra).toBe(14);
  });

  it('should calculate team ERA over 9 innings for an adult league', () => {
    expect(teamStatRow({ ...input, statInnings: 9 }).stats.teamEra).toBe(18);
  });

  it("should write an opponent team's stat line under opponent_team_id", () => {
    expect(teamStatRow({ ...input, statInnings: 7, isOpponentTeam: true })).toMatchObject({ team_id: null, opponent_team_id: 't1' });
  });
});

describe('standingRow', () => {
  const base = {
    leagueId: 'L', season: 'S', teamId: 't1', opponentTeamId: null, divisionId: null, teamName: 'Hawks',
    record: { wins: 2, losses: 0, ties: 0, runsFor: 9, runsAgainst: 3, winPct: 1 },
  };

  it('should carry the current streak', () => {
    expect(standingRow({ ...base, streak: 'W2' }).streak).toBe('W2');
  });

  it('should write an empty streak for a team without one', () => {
    expect(standingRow(base).streak).toBe('');
  });
});
