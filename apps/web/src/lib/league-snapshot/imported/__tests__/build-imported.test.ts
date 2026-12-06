import { buildImportedSeasonSnapshot, importedCounts, type ImportedPlayerLine, type ImportedTeamLine } from '../build-imported';

const OLDER = { batchId: 'A', committedAt: '2026-01-01T00:00:00Z' };
const NEWER = { batchId: 'B', committedAt: '2026-02-01T00:00:00Z' };

function line(over: Partial<ImportedPlayerLine>): ImportedPlayerLine {
  return {
    ...OLDER,
    playerId: 'p1',
    subject: { teamId: 't1' },
    playerName: 'Ada Lovelace',
    gameDate: null,
    gameKey: null,
    isSeasonSummary: true,
    gamesPlayed: 10,
    batting: null,
    pitching: null,
    fielding: null,
    ...over,
  };
}

function teamLine(over: Partial<ImportedTeamLine>): ImportedTeamLine {
  return { ...OLDER, subject: { teamId: 't1' }, gameKey: null, isSeasonSummary: true, wins: 0, losses: 0, ties: 0, runsFor: 0, runsAgainst: 0, ...over };
}

function build(players: ImportedPlayerLine[], teams: ImportedTeamLine[] = [], statInnings = 7) {
  return buildImportedSeasonSnapshot({
    leagueId: 'L',
    season: 'Summer 2009',
    statInnings,
    players,
    teams,
    teamInfo: new Map([
      ['t1', { name: 'Reds', divisionId: null }],
      ['t2', { name: 'Blues', divisionId: 'd1' }],
      ['ot1', { name: 'Old Team', divisionId: null }],
    ]),
    playerInfo: new Map([['p1', { firstName: 'Ada', lastName: 'Lovelace', optOut: false }]]),
  });
}

const seasonRow = (snapshot: ReturnType<typeof build>, playerId = 'p1') =>
  snapshot.players.find((r) => r.scope === 'season' && r.player_id === playerId);

describe('buildImportedSeasonSnapshot', () => {
  it('should keep only the newest batch per player, team and kind', () => {
    const snapshot = build([
      line({ ...OLDER, batting: { pa: 40, ab: 36, h: 10 } }),
      line({ ...NEWER, batting: { pa: 40, ab: 36, h: 10 } }),
    ]);
    expect(seasonRow(snapshot)?.stats.hits).toBe(10);
  });

  it('should combine a batting batch and a pitching batch', () => {
    const snapshot = build([
      line({ ...OLDER, batting: { pa: 40, ab: 36, h: 10 } }),
      line({ ...NEWER, pitching: { ipOuts: 27, er: 3 } }),
    ]);
    expect(seasonRow(snapshot)?.stats.hits).toBe(10);
    // 3 earned runs over 9 innings, per 7.
    expect(seasonRow(snapshot)?.stats.era).toBeCloseTo(2.333, 2);
  });

  it('should write team and season scope rows for a player on two teams', () => {
    const snapshot = build([
      line({ subject: { teamId: 't1' }, gameDate: '2009-06-01', gameKey: 'g1', isSeasonSummary: false, batting: { pa: 4, ab: 4, h: 1 } }),
      line({ subject: { teamId: 't2' }, gameDate: '2009-07-01', gameKey: 'g2', isSeasonSummary: false, batting: { pa: 4, ab: 4, h: 2 } }),
    ]);
    expect(snapshot.players.filter((r) => r.scope === 'team')).toHaveLength(2);
    expect(seasonRow(snapshot)).toMatchObject({ team_id: 't2', team_name: 'Blues' });
    expect(seasonRow(snapshot)?.stats.hits).toBe(3);
  });

  it('should put historical team lines under opponent_team_id', () => {
    const snapshot = build(
      [line({ subject: { opponentTeamId: 'ot1' }, batting: { pa: 4, ab: 4, h: 1 } })],
      [teamLine({ subject: { opponentTeamId: 'ot1' }, wins: 3, losses: 1 })],
    );
    expect(seasonRow(snapshot)).toMatchObject({ team_id: null, opponent_team_id: 'ot1', team_name: 'Old Team' });
    expect(snapshot.standings[0]).toMatchObject({ team_id: null, opponent_team_id: 'ot1', wins: 3, losses: 1 });
    expect(snapshot.teamStats[0]).toMatchObject({ team_id: null, opponent_team_id: 'ot1' });
  });

  it('should skip lines with no player', () => {
    const snapshot = build([line({ playerId: null, batting: { pa: 4, ab: 4, h: 1 } })]);
    expect(snapshot.players).toHaveLength(0);
  });

  it('should leave standings empty without team lines but still write team stats', () => {
    const snapshot = build([line({ batting: { pa: 4, ab: 4, h: 1 } })]);
    expect(snapshot.standings).toHaveLength(0);
    expect(snapshot.teamStats).toEqual([
      expect.objectContaining({ team_id: 't1', stats: expect.objectContaining({ teamAvg: 0.25, runsScored: 0 }) }),
    ]);
    expect(snapshot.spotlights).toHaveLength(0);
  });

  it("should compute ERA per the league's stat innings", () => {
    const snapshot = build([line({ pitching: { ipOuts: 27, er: 3 } })], [], 9);
    expect(seasonRow(snapshot)?.stats.era).toBeCloseTo(3, 5);
  });

  it('should keep the newest team record per team', () => {
    const snapshot = build([], [teamLine({ ...OLDER, wins: 1 }), teamLine({ ...NEWER, wins: 7, runsFor: 50, runsAgainst: 20 })]);
    expect(snapshot.standings[0]).toMatchObject({ team_id: 't1', wins: 7, runs_for: 50, win_pct: 1 });
  });

  it('should name a player missing from the roster from the imported name', () => {
    const snapshot = build([line({ playerId: 'p9', playerName: 'Grace B. Hopper', batting: { pa: 1, ab: 1 } })]);
    expect(seasonRow(snapshot, 'p9')).toMatchObject({ first_name: 'Grace B.', last_name: 'Hopper', public_opt_out: false });
  });

  it('should add game rows from separate batches of one season', () => {
    const game = (over: Partial<ImportedPlayerLine>) => line({ isSeasonSummary: false, gamesPlayed: 1, ...over });
    const snapshot = build([
      game({ ...OLDER, gameKey: 'g1', gameDate: '2009-06-01', batting: { pa: 4, ab: 4, h: 1 } }),
      game({ ...NEWER, gameKey: 'g2', gameDate: '2009-06-02', batting: { pa: 4, ab: 4, h: 2 } }),
    ]);
    expect(seasonRow(snapshot)?.stats.hits).toBe(3);
  });

  it('should keep the newest copy of a game imported twice', () => {
    const game = (over: Partial<ImportedPlayerLine>) => line({ isSeasonSummary: false, gamesPlayed: 1, gameKey: 'g1', ...over });
    const snapshot = build([game({ ...OLDER, batting: { pa: 4, ab: 4, h: 1 } }), game({ ...NEWER, batting: { pa: 4, ab: 4, h: 2 } })]);
    expect(seasonRow(snapshot)?.stats.hits).toBe(2);
  });

  it('should add team game records from separate batches', () => {
    const game = (over: Partial<ImportedTeamLine>) => teamLine({ isSeasonSummary: false, ...over });
    const snapshot = build([], [game({ ...OLDER, gameKey: 'g1', wins: 1 }), game({ ...NEWER, gameKey: 'g2', losses: 1 })]);
    expect(snapshot.standings[0]).toMatchObject({ wins: 1, losses: 1 });
  });

  it("should compute a historical team's ERA from its pitchers' lines", () => {
    const snapshot = build([line({ pitching: { ipOuts: 27, er: 3 } })]);
    expect(snapshot.teamStats[0].stats.teamEra).toBe(2.33);
  });

  it("should count only the newest batch's undated game rows, every one of them", () => {
    const game = (over: Partial<ImportedPlayerLine>) => line({ isSeasonSummary: false, gamesPlayed: 1, gameKey: null, ...over });
    const snapshot = build([
      game({ ...OLDER, batting: { pa: 4, ab: 4, h: 5 } }),
      game({ ...NEWER, batting: { pa: 4, ab: 4, h: 1 } }),
      game({ ...NEWER, batting: { pa: 4, ab: 4, h: 2 } }),
    ]);
    expect(seasonRow(snapshot)?.stats.hits).toBe(3);
  });

  it('should not count game rows alongside a season line in the same batch', () => {
    const snapshot = build(
      [
        line({ batting: { pa: 40, ab: 36, h: 10 } }),
        line({ isSeasonSummary: false, gamesPlayed: 1, gameKey: 'g1', batting: { pa: 4, ab: 4, h: 2 } }),
      ],
      [teamLine({ wins: 7, losses: 3 }), teamLine({ isSeasonSummary: false, gameKey: 'g1', wins: 1 })],
    );
    expect(seasonRow(snapshot)?.stats.hits).toBe(10);
    expect(snapshot.standings[0]).toMatchObject({ wins: 7, losses: 3 });
  });

  it('should keep an earlier season line over a later batch of a few games', () => {
    const snapshot = build([
      line({ ...OLDER, batting: { pa: 40, ab: 36, h: 10 } }),
      line({ ...NEWER, isSeasonSummary: false, gamesPlayed: 1, gameKey: 'g9', batting: { pa: 4, ab: 4, h: 1 } }),
    ]);
    expect(seasonRow(snapshot)?.stats.hits).toBe(10);
  });

  it('should count two games on one date in one batch', () => {
    const game = (over: Partial<ImportedPlayerLine>) =>
      line({ isSeasonSummary: false, gamesPlayed: 1, gameKey: 'date:2009-06-01|Rockets', ...over });
    const snapshot = build([game({ batting: { pa: 4, ab: 4, h: 1 } }), game({ batting: { pa: 4, ab: 4, h: 2 } })]);
    expect(seasonRow(snapshot)?.stats.hits).toBe(3);
  });
});

describe('importedCounts', () => {
  it('should write wins only when every pitching line has them', () => {
    const partial = importedCounts({ batting: [], pitching: [line({ pitching: { w: 2 } }), line({ pitching: { ipOuts: 3 } })] });
    expect('wins' in partial).toBe(false);
    const full = importedCounts({ batting: [], pitching: [line({ pitching: { w: 2 } }), line({ pitching: { w: 1 } })] });
    expect(full.wins).toBe(3);
  });

  it('should use games played for pitchingGames when a line lacks g', () => {
    const counts = importedCounts({
      batting: [],
      pitching: [line({ gamesPlayed: 4, pitching: { g: 3 } }), line({ gamesPlayed: 2, pitching: {} })],
    });
    expect(counts.pitchingGames).toBe(6);
  });

  it('should take pitchingGames from g when every line has it', () => {
    const counts = importedCounts({ batting: [], pitching: [line({ gamesPlayed: 10, pitching: { g: 3 } })] });
    expect(counts.pitchingGames).toBe(3);
  });

  it('should write batting games from games played and counts from the lines', () => {
    const counts = importedCounts({ batting: [line({ gamesPlayed: 5, batting: { ab: 20, so: 4, sb: 2 } })], pitching: [] });
    expect(counts).toMatchObject({ battingGames: 5, atBats: 20, strikeoutsB: 4, stolenBases: 2 });
    expect('pitchingGames' in counts).toBe(false);
  });
});

describe('buildImportedSeasonSnapshot — counts', () => {
  it('should write import counts on team and season rows', () => {
    const snapshot = build([
      line({ subject: { teamId: 't1' }, batting: { pa: 10, ab: 9, h: 3, sb: 2 } }),
      line({ subject: { teamId: 't2' }, batting: { pa: 10, ab: 9, h: 3, sb: 1 } }),
    ]);
    const teamRows = snapshot.players.filter((r) => r.scope === 'team');
    expect(teamRows.find((r) => r.team_id === 't1')?.stats.stolenBases).toBe(2);
    expect(teamRows.find((r) => r.team_id === 't2')?.stats.stolenBases).toBe(1);
    expect(seasonRow(snapshot)?.stats.stolenBases).toBe(3);
  });
});
