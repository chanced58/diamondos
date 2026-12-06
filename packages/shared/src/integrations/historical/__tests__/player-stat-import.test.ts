import { homeTeamAdapter } from '../home-team-adapter';
import { autoDetectMapping } from '../mapping-engine';
import {
  buildHistoricalImport,
  checkPlayerStatRow,
  guessSeasonFromFileNames,
  playerExternalId,
  summarizeImportTotals,
  totalsBalanceWarnings,
  MAX_IMPORT_TEAM_KEY_LENGTH,
} from '../player-stat-import';
import { HTO_BATTING_CSV, HTO_PITCHING_CSV } from '../__fixtures__/home-team-online';
import type { ColumnMapping, NormalizedPlayerGameStatRow } from '../types';

const SEASON = { seasonYear: 2009, seasonLabel: 'Summer 2009' };

function build(
  files: { name: string; csv: string }[],
  edit?: (m: Record<string, ColumnMapping>) => void,
  statInnings?: number,
) {
  const parsed = homeTeamAdapter.detectAndParse(files.map((f) => ({ name: f.name, bytes: f.csv })));
  const mappings: Record<string, ColumnMapping> = {};
  for (const file of parsed.files) {
    mappings[file.fileName] = autoDetectMapping(
      file.columns,
      homeTeamAdapter.aliasesFor(file.category, file.statKind),
    );
  }
  edit?.(mappings);
  return buildHistoricalImport(homeTeamAdapter, parsed.files, mappings, SEASON, statInnings);
}

const BOTH = [
  { name: 'batting.csv', csv: HTO_BATTING_CSV },
  { name: 'pitching.csv', csv: HTO_PITCHING_CSV },
];

describe('buildHistoricalImport', () => {
  it("merges a player's batting and pitching lines for the same team into one season line", () => {
    const { playerLines } = build(BOTH);
    const ada = playerLines.filter((l) => l.playerName === 'Ada Lovelace');
    expect(ada).toHaveLength(1);
    expect(ada[0]).toMatchObject({
      externalPlayerId: 'syn:ada lovelace@rockets',
      sourceTeam: 'Rockets',
      jerseyNumber: 5,
      isSeasonSummary: true,
      gamesPlayed: 17,
      batting: { ab: 45, h: 20 },
      pitching: { g: 3, ipOuts: 19, h: 6 },
      sourceFiles: ['batting.csv', 'pitching.csv'],
    });
  });

  it('gives a pitcher with no batting line his games pitched', () => {
    const { playerLines } = build(BOTH);
    const charles = playerLines.find((l) => l.playerName === 'Charles Babbage');
    expect(charles).toMatchObject({ gamesPlayed: 1, sourceTeam: 'Comets' });
    expect(charles?.batting).toBeUndefined();
  });

  it('folds an asterisked team into the plain team and marks it', () => {
    const { sourceTeams, playerLines } = build(BOTH);
    expect(sourceTeams).toEqual([
      { key: 'comets', name: 'Comets', players: 3, teamRows: 0, games: 0, marked: false },
      { key: 'rockets', name: 'Rockets', players: 2, teamRows: 0, games: 0, marked: true },
    ]);
    expect(playerLines.find((l) => l.playerName === 'Alan Turing')?.externalPlayerId).toBe(
      'syn:alan turing@rockets',
    );
  });

  it('reports a clean file with notes only', () => {
    const { issues } = build(BOTH);
    expect(issues.filter((i) => i.severity === 'warning')).toEqual([]);
    expect(issues).toEqual([
      expect.objectContaining({
        fileName: 'batting.csv',
        line: 5,
        severity: 'note',
        message: 'Grace Hopper is listed with "(Coach)"; the note is left off the name.',
      }),
      expect.objectContaining({
        fileName: 'pitching.csv',
        line: null,
        playerName: null,
        severity: 'note',
        message: "ERA in pitching.csv is read as per 9 innings, which matches the file's earned runs and innings.",
      }),
    ]);
  });

  it("fills in a pitcher's earned runs from ERA when ER isn't mapped", () => {
    const { playerLines, issues } = build(
      BOTH,
      (m) => {
        delete m['pitching.csv'].ER;
      },
      9,
    );
    expect(playerLines.find((l) => l.playerName === 'Ada Lovelace')?.pitching?.er).toBe(6);
    expect(issues.filter((i) => i.severity === 'warning')).toEqual([]);
    expect(issues.map((i) => i.message)).toEqual(
      expect.arrayContaining([
        "ERA in pitching.csv is read as per 9 innings, the league's setting; the file has no earned runs to check it against.",
        'Earned runs on 1 pitching line in pitching.csv were worked out from ERA.',
      ]),
    );
  });

  it("warns on a pitcher whose ERA can't fill in earned runs, and skips an unreadable ERA", () => {
    const noInnings = (era: string) =>
      `${HTO_PITCHING_CSV}\n3,"Noether, Emmy",Comets,1,0,0,0,0,0,0,0,3,2,3,3,0,1,0,0,0,,0,,${era}`;
    const withoutEr = (m: Record<string, ColumnMapping>) => {
      delete m['pitching.csv'].ER;
    };

    const infinite = build([{ name: 'pitching.csv', csv: noInnings('INF') }], withoutEr);
    expect(infinite.issues.some((i) => i.playerName === 'Emmy Noether')).toBe(false);

    const { issues } = build([{ name: 'pitching.csv', csv: noInnings('13.50') }], withoutEr);
    expect(issues).toContainEqual(
      expect.objectContaining({
        severity: 'warning',
        playerName: 'Emmy Noether',
        message: "Emmy Noether: ERA 13.50 can't fill in earned runs without innings pitched.",
      }),
    );
  });

  it("says why it fell back when the file's ERA matches no basis", () => {
    // Ada's 6 ER over 6.1 IP at 6 innings a game = 5.68
    const pitching = HTO_PITCHING_CSV.replace(/,8\.53$/m, ',5.68');
    const { issues } = build([{ name: 'pitching.csv', csv: pitching }]);
    expect(issues.map((i) => i.message)).toContain(
      "ERA in pitching.csv is read as per 7 innings, the league's setting; the file's ERA doesn't match its earned runs and innings at 7 or 9 innings a game.",
    );
  });

  it('counts pitching lines, once per line, when ERA fills in earned runs in a per-game file', () => {
    const games = [
      'Name,Team,Date,INN,H,R,ERA',
      'Ada,Rockets,2009-06-01,3.0,2,1,3.00',
      'Ada,Rockets,2009-06-08,3.0,2,2,6.00',
      'Ada,Rockets,2009-06-08,3.0,2,2,6.00',
    ].join('\n');
    const { issues } = build([{ name: 'games.csv', csv: games }], undefined, 9);
    expect(issues.map((i) => i.message)).toContain(
      'Earned runs on 2 pitching lines in games.csv were worked out from ERA.',
    );
  });

  it('says nothing about ERA when the file has no ERA column', () => {
    const { issues } = build(BOTH, (m) => {
      delete m['pitching.csv'].ERA;
    });
    expect(issues.some((i) => i.message.includes('ERA'))).toBe(false);
  });

  it('catches a column mapped to the wrong field through the published rates', () => {
    // Map the pitching file's H to walks: WHIP no longer adds up.
    const { issues } = build(BOTH, (m) => {
      m['pitching.csv'].H = 'pit_bb';
      m['pitching.csv'].BB = 'pit_h';
      m['batting.csv'].H = 'bat_2b';
      m['batting.csv']['2B'] = 'bat_h';
    });
    const warnings = issues.filter((i) => i.severity === 'warning').map((i) => i.message);
    expect(warnings).toEqual(
      expect.arrayContaining([
        expect.stringContaining("Ada Lovelace: the file's AVG 0.444 doesn't match H/AB 0.000"),
      ]),
    );
  });

  it('keeps only the first of two lines for the same player and team', () => {
    const duplicate = `${HTO_BATTING_CSV}\n5,"Lovelace, Ada",Rockets,1,4,4,1,1,0,0,0,0,0,0,0,0,0,0,0,.250,.250,.250,.500`;
    const { playerLines, issues } = build([{ name: 'batting.csv', csv: duplicate }]);
    expect(playerLines.find((l) => l.playerName === 'Ada Lovelace')?.batting?.ab).toBe(45);
    expect(issues).toContainEqual(
      expect.objectContaining({
        line: 6,
        severity: 'warning',
        message: 'Ada Lovelace has a second batting line for Rockets; only the first is imported.',
      }),
    );
  });

  it('keeps the same name on two teams as two players', () => {
    const twoTeams = `${HTO_BATTING_CSV}\n8,"Lovelace, Ada",Comets,2,8,8,1,2,0,0,0,1,0,0,1,0,0,0,0,.250,.250,.250,.500`;
    const { playerLines } = build([{ name: 'batting.csv', csv: twoTeams }]);
    expect(
      playerLines.filter((l) => l.playerName === 'Ada Lovelace').map((l) => l.externalPlayerId),
    ).toEqual(['syn:ada lovelace@rockets', 'syn:ada lovelace@comets']);
  });

  it('collects team stat rows and their teams', () => {
    const { teamLines, sourceTeams } = build([
      { name: 'standings.csv', csv: 'Team,GP,W,L,T,RF,RA\nComets,18,12,6,0,140,90\nNebulas,18,4,14,0,80,150' },
    ]);
    expect(teamLines.map((t) => [t.teamName, t.wins, t.sourceFile])).toEqual([
      ['Comets', 12, 'standings.csv'],
      ['Nebulas', 4, 'standings.csv'],
    ]);
    expect(sourceTeams.map((t) => [t.name, t.teamRows])).toEqual([
      ['Comets', 1],
      ['Nebulas', 1],
    ]);
  });

  it('keeps one line per game for single-game files', () => {
    const csv = [
      'PlayerID,Number,Last,First,Date,Opponent,GP,PA,AB,H,IP,HA,BBA',
      'p1,7,Lovelace,Ada,2026-05-01,Comets,1,4,4,2,2.1,3,1',
      'p1,7,Lovelace,Ada,2026-05-08,Nebulas,1,3,3,1,,,',
    ].join('\n');
    const { playerLines } = build([{ name: 'games.csv', csv }]);
    expect(playerLines.map((l) => [l.externalPlayerId, l.gameDate, l.isSeasonSummary])).toEqual([
      ['p1', '2026-05-01', false],
      ['p1', '2026-05-08', false],
    ]);
    expect(playerLines[0].pitching).toMatchObject({ ipOuts: 7, h: 3, bb: 1 });
  });
});

describe('checkPlayerStatRow', () => {
  const base: NormalizedPlayerGameStatRow = {
    externalPlayerId: null,
    externalGameId: null,
    playerName: 'Ada Lovelace',
    firstName: 'Ada',
    lastName: 'Lovelace',
    nameNote: null,
    jerseyNumber: null,
    sourceTeam: null,
    sourceTeamMarked: false,
    seasonYear: 2009,
    seasonLabel: null,
    gameDate: null,
    opponentLabel: null,
    isSeasonSummary: true,
    gamesPlayed: 1,
  };

  it('accepts consistent numbers, including rounded rates', () => {
    expect(
      checkPlayerStatRow({
        ...base,
        batting: { pa: 81, ab: 57, h: 22, '2b': 2, '3b': 2, hr: 0 },
        pitching: { ipOuts: 19, h: 6, bb: 6, r: 8, er: 6 },
        published: { avg: 0.386, whip: 1.89 },
      }),
    ).toEqual([]);
  });

  it('accepts consistent OBP, SLG, OPS and OBA', () => {
    expect(
      checkPlayerStatRow({
        ...base,
        batting: { ab: 45, h: 20, '2b': 0, '3b': 2, hr: 1, bb: 17, hbp: 3, sf: 7 },
        pitching: { ipOuts: 19, h: 6, bb: 6, hbp: 2, bf: 33, r: 8, er: 6 },
        published: { obp: 0.556, slg: 0.6, ops: 1.156, oba: 0.24 },
      }),
    ).toEqual([]);
  });

  it('flags rates that disagree with the counts', () => {
    expect(
      checkPlayerStatRow({
        ...base,
        batting: { ab: 45, h: 20, '2b': 0, '3b': 2, hr: 1, bb: 17, hbp: 3, sf: 7 },
        pitching: { ipOuts: 19, h: 6, bb: 6, hbp: 2, bf: 33, r: 8, er: 6 },
        published: { obp: 0.5, slg: 0.5, ops: 1.0, oba: 0.3 },
      }),
    ).toEqual([
      "the file's OBP 0.500 doesn't match (H+BB+HBP)/(AB+BB+HBP+SF) 0.556",
      "the file's SLG 0.500 doesn't match TB/AB 0.600",
      "the file's OPS 1.000 doesn't match OBP+SLG 1.156",
      "the file's OBA 0.300 doesn't match H/(BF−BB−HBP) 0.240",
    ]);
  });

  it('skips a rate check when a count it needs is missing', () => {
    expect(
      checkPlayerStatRow({
        ...base,
        batting: { ab: 45, h: 20, bb: 17 },
        pitching: { ipOuts: 19, h: 6 },
        published: { obp: 0.1, slg: 0.1, ops: 0.1, oba: 0.9 },
      }),
    ).toEqual([]);
  });

  it('checks ERA at the innings basis it is given', () => {
    const pitcher = { ...base, pitching: { ipOuts: 19, r: 8, er: 6 }, published: { era: 8.53 } };
    expect(checkPlayerStatRow(pitcher, 9)).toEqual([]);
    expect(checkPlayerStatRow(pitcher, 7)).toEqual(["the file's ERA 8.53 doesn't match ER×7/IP 6.63"]);
    expect(checkPlayerStatRow({ ...pitcher, pitching: { ipOuts: 19 } }, 7)).toEqual([]);
  });

  it('flags impossible batting and pitching lines', () => {
    expect(
      checkPlayerStatRow({
        ...base,
        batting: { pa: 3, ab: 4, h: 5, '2b': 6 },
        pitching: { r: 1, er: 2 },
      }),
    ).toEqual([
      'more hits (5) than at-bats (4)',
      'more extra-base hits (6) than hits (5)',
      'more at-bats (4) than plate appearances (3)',
      'more earned runs (2) than runs (1)',
    ]);
  });
});

describe('playerExternalId', () => {
  it("prefers the source's id and otherwise derives one from name and team", () => {
    expect(playerExternalId({ externalPlayerId: 'p1', playerName: 'Ada', sourceTeam: 'X' })).toBe('p1');
    expect(
      playerExternalId({ externalPlayerId: null, playerName: 'Ada  Lovelace Jr.', sourceTeam: 'Expos II' }),
    ).toBe('syn:ada lovelace jr@expos ii');
    expect(playerExternalId({ externalPlayerId: null, playerName: 'José Núñez', sourceTeam: '東京' })).toBe(
      'syn:jose nunez@東京',
    );
    expect(playerExternalId({ externalPlayerId: null, playerName: 'Ada Lovelace', sourceTeam: null })).toBe(
      'syn:ada lovelace',
    );
  });
});

describe('guessSeasonFromFileNames', () => {
  it('reads the year and season from a Home Team Online file name', () => {
    expect(guessSeasonFromFileNames(['MSBL_Summer_2009_Batting_Stats.csv'])).toEqual({
      seasonYear: 2009,
      seasonLabel: 'Summer 2009',
    });
  });

  it('returns the year alone without a season word, and nothing without a year', () => {
    expect(guessSeasonFromFileNames(['stats-2014.csv'])).toEqual({ seasonYear: 2014, seasonLabel: null });
    expect(guessSeasonFromFileNames(['batting.csv'])).toEqual({ seasonYear: null, seasonLabel: null });
  });
});

describe('summarizeImportTotals and totalsBalanceWarnings', () => {
  it('sums both sides and flags a pitching file that covers fewer innings than the batting file', () => {
    const totals = summarizeImportTotals(build(BOTH).playerLines);
    expect(totals).toEqual({
      players: 5,
      batters: 4,
      pitchers: 2,
      batting: { ab: 74, h: 24, r: 25, hr: 1, bb: 20, so: 17 },
      pitching: { outs: 19, h: 6, r: 9, hr: 0, bb: 8, so: 3, w: 0, l: 2 },
    });
    expect(totalsBalanceWarnings(totals)).toEqual([
      'Batters have 24 hits but pitchers allowed 6.',
      'Batters have 25 runs but pitchers allowed 9.',
      'Batters have 20 walks but pitchers allowed 8.',
      'Batters have 17 strikeouts but pitchers allowed 3.',
      'Pitchers have 0 wins but 2 losses.',
    ]);
  });

  it('says nothing when the sides balance or one side is missing', () => {
    const balanced = summarizeImportTotals([]);
    expect(totalsBalanceWarnings(balanced)).toEqual([]);
    const battingOnly = summarizeImportTotals(build([{ name: 'batting.csv', csv: HTO_BATTING_CSV }]).playerLines);
    expect(totalsBalanceWarnings(battingOnly)).toEqual([]);
  });
});

describe('buildHistoricalImport identity and merge rules', () => {
  const HEADER = 'No,Name,Team,G,PA,AB,R,H';

  it('keeps teams with non-Latin names apart', () => {
    const csv = [HEADER, '1,"Sato, Ken",東京,5,10,9,1,3', '2,"Kato, Jun",大阪,5,10,9,1,3'].join('\n');
    const { sourceTeams, playerLines } = build([{ name: 'batting.csv', csv }]);
    expect(sourceTeams.map((t) => [t.key, t.name])).toEqual([
      ['大阪', '大阪'],
      ['東京', '東京'],
    ]);
    expect(playerLines.map((l) => l.sourceTeamKey).sort()).toEqual(['大阪', '東京']);
  });

  it('keeps John Smith and John Smith Jr. on the same team as two players', () => {
    const csv = [HEADER, '1,"Smith, John",Comets,5,10,9,1,3', '2,"Smith Jr., John",Comets,4,8,8,0,2'].join('\n');
    const { playerLines, issues } = build([{ name: 'batting.csv', csv }]);
    expect(playerLines.map((l) => [l.externalPlayerId, l.batting?.ab])).toEqual([
      ['syn:john smith@comets', 9],
      ['syn:john smith jr@comets', 8],
    ]);
    expect(issues).toEqual([]);
  });

  it('keeps two same-named players on one team apart by jersey, and merges each one\'s pitching', () => {
    const batting = [HEADER, '5,"Smith, John",Comets,10,30,28,4,9', '7,"Smith, John",Comets,8,20,18,2,5'].join('\n');
    const pitching = ['No,Name,Team,G,INN,H,BB', '7,"Smith, John",Comets,3,9.0,8,2'].join('\n');
    const { playerLines, issues } = build([
      { name: 'batting.csv', csv: batting },
      { name: 'pitching.csv', csv: pitching },
    ]);
    expect(playerLines.map((l) => [l.externalPlayerId, l.batting?.ab, l.pitching?.ipOuts ?? null])).toEqual([
      ['syn:john smith@comets#5', 28, null],
      ['syn:john smith@comets#7', 18, 27],
    ]);
    expect(issues).toEqual([
      expect.objectContaining({
        severity: 'note',
        message: '2 players named John Smith on Comets have different jersey numbers (#5, #7) and are imported as different players.',
      }),
    ]);
  });

  it('tells same-named players apart by jersey across games, not only within one game', () => {
    const csv = [
      'Number,Last,First,Team,Date,Opponent,GP,AB,H',
      '5,Smith,John,Comets,2026-05-01,Rockets,1,4,2',
      '7,Smith,John,Comets,2026-05-02,Rockets,1,3,1',
      ',Smith,John,Comets,2026-05-03,Rockets,1,2,0',
    ].join('\n');
    const { playerLines, issues } = build([{ name: 'games.csv', csv }]);
    expect(playerLines.map((l) => [l.externalPlayerId, l.gameDate, l.jerseyNumber])).toEqual([
      ['syn:john smith@comets#5', '2026-05-01', 5],
      ['syn:john smith@comets#5', '2026-05-03', 5],
      ['syn:john smith@comets#7', '2026-05-02', 7],
    ]);
    expect(issues).toEqual([
      expect.objectContaining({
        message: '2 players named John Smith on Comets have different jersey numbers (#5, #7) and are imported as different players.',
      }),
    ]);
  });

  it('keeps one line per team for a source player id that played for two teams', () => {
    const csv = ['PlayerID,Name,Team,G,AB,H', 'p42,"Lovelace, Ada",Comets,5,9,3', 'p42,"Lovelace, Ada",Rockets,4,8,2'].join(
      '\n',
    );
    const { playerLines } = build([{ name: 'batting.csv', csv }]);
    expect(playerLines.map((l) => [l.externalPlayerId, l.sourceTeam, l.batting?.ab])).toEqual([
      ['p42', 'Comets', 9],
      ['p42', 'Rockets', 8],
    ]);
  });

  it("keeps the accepted batting line's games played, not a rejected duplicate's", () => {
    const csv = [HEADER, '5,"Lovelace, Ada",Comets,12,40,36,5,10', '5,"Lovelace, Ada",Comets,3,9,9,1,2'].join('\n');
    const { playerLines } = build([{ name: 'batting.csv', csv }]);
    expect(playerLines[0]).toMatchObject({ gamesPlayed: 12, batting: { ab: 36 } });
  });

  it('keeps a reported G of zero and falls back only when G is missing', () => {
    const csv = [HEADER, '5,"Lovelace, Ada",Comets,0,0,0,0,0'].join('\n');
    expect(build([{ name: 'batting.csv', csv }]).playerLines[0].gamesPlayed).toBe(0);

    const noG = ['No,Name,Team,AB,H', '5,"Lovelace, Ada",Comets,9,3'].join('\n');
    expect(build([{ name: 'batting.csv', csv: noG }]).playerLines[0].gamesPlayed).toBe(1);
  });

  it('reports the line a row is on in the spreadsheet, blank lines included', () => {
    const csv = [HEADER, '', '5,"Lovelace, Ada",Comets,5,3,4,1,9', '', '6,"Turing, Alan",Comets,5,10,8,1,9'].join('\n');
    const { issues } = build([{ name: 'batting.csv', csv }]);
    expect(issues.map((i) => [i.line, i.playerName])).toEqual([
      [3, 'Ada Lovelace'],
      [3, 'Ada Lovelace'],
      [5, 'Alan Turing'],
    ]);
  });

  it('leaves out a row whose team name is too long to carry through the import', () => {
    const longTeam = 'T'.repeat(MAX_IMPORT_TEAM_KEY_LENGTH + 1);
    const csv = [HEADER, `5,"Lovelace, Ada",${longTeam},5,10,9,1,3`].join('\n');
    const { playerLines, sourceTeams, issues } = build([{ name: 'batting.csv', csv }]);
    expect(playerLines).toEqual([]);
    expect(sourceTeams).toEqual([]);
    expect(issues).toEqual([expect.objectContaining({ line: 2, severity: 'warning' })]);
  });
});

describe('checkPlayerStatRow with missing columns', () => {
  it('does not treat a column the file lacks as zero', () => {
    expect(
      checkPlayerStatRow({
        externalPlayerId: null,
        externalGameId: null,
        playerName: 'Ada Lovelace',
        firstName: 'Ada',
        lastName: 'Lovelace',
        nameNote: null,
        jerseyNumber: null,
        sourceTeam: null,
        sourceTeamMarked: false,
        seasonYear: 2009,
        seasonLabel: null,
        gameDate: null,
        opponentLabel: null,
        isSeasonSummary: true,
        gamesPlayed: 1,
        batting: { h: 8, hr: 1 },
        pitching: { er: 3 },
        published: { avg: 0.4, whip: 1.2 },
      }),
    ).toEqual([]);
  });
});

describe('totals coverage', () => {
  it('treats a total as partial when one of two pitching files has no column for it', () => {
    const withWalks = ['No,Name,Team,G,INN,H,R,BB,SO', '5,"Lovelace, Ada",Rockets,3,6.1,6,8,6,3'].join('\n');
    const withoutWalks = ['No,Name,Team,G,INN,H,R,SO', '9,"Babbage, Charles",Comets,2,4.0,24,17,14'].join('\n');
    const result = build([
      { name: 'batting.csv', csv: HTO_BATTING_CSV },
      { name: 'pitching-a.csv', csv: withWalks },
      { name: 'pitching-b.csv', csv: withoutWalks },
    ]);
    expect(result.coverage.pitching).toMatchObject({ bb: false, h: true, outs: true });
    const totals = summarizeImportTotals(result.playerLines, result.coverage);
    expect(totals.pitching.bb).toBeNull();
    expect(totals.pitching.h).toBe(30);
    expect(totalsBalanceWarnings(totals).some((w) => w.includes('walks'))).toBe(false);
  });


  it('compares only the metrics both sides report', () => {
    const pitchingNoWalks = ['No,Name,Team,G,INN,H,R,SO', '5,"Lovelace, Ada",Rockets,3,6.1,24,25,17'].join('\n');
    const totals = summarizeImportTotals(
      build([
        { name: 'batting.csv', csv: HTO_BATTING_CSV },
        { name: 'pitching.csv', csv: pitchingNoWalks },
      ]).playerLines,
    );
    expect(totals.pitching).toMatchObject({ bb: null, w: null, l: null, h: 24 });
    expect(totalsBalanceWarnings(totals)).toEqual([]);
  });
});

describe('buildHistoricalImport with game scores', () => {
  it('adds game scores to the build and lists opponent-only teams', () => {
    const csv = [
      'game_id,date,team,opponent,home_away,result,runs',
      '1,2009-06-01,Comets,Rockets,away,L,1',
      '1,2009-06-01,Rockets,Comets,home,W,2',
      '2,2009-06-02,Comets,Meteors,home,W,4',
      '2,2009-06-02,Meteors,Comets,away,L,3',
      '3,2009-06-03,Comets,Rockets,home,,',
      '3,2009-06-03,Rockets,Comets,away,,',
    ].join('\n');
    const result = build([...BOTH, { name: 'scores.csv', csv }]);
    expect(result.gameLines).toHaveLength(2);
    expect(result.gameCounts).toEqual({ regularSeason: 2, playoffs: 0, forfeits: 0, notPlayed: 1, leftOut: 0 });
    const comets = result.sourceTeams.find((t) => t.key === 'comets');
    expect(comets?.games).toBe(2);
    const meteors = result.sourceTeams.find((t) => t.key === 'meteors');
    expect(meteors).toMatchObject({ name: 'Meteors', games: 1, players: 0, teamRows: 0 });
  });

  it('has no games and zero counts without a scores file', () => {
    const result = build(BOTH);
    expect(result.gameLines).toEqual([]);
    expect(result.gameCounts).toEqual({ regularSeason: 0, playoffs: 0, forfeits: 0, notPlayed: 0, leftOut: 0 });
    expect(result.sourceTeams.every((t) => t.games === 0)).toBe(true);
  });
});
