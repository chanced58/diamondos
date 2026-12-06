import { homeTeamAdapter, ipToOuts, historicalImportAdapterFor, parseGameTime } from '../home-team-adapter';
import { toHomeTeamTeamStatsCsv } from '../home-team-export';
import { MSBL_2009_PLAYOFF_SCORES_CSV } from '../__fixtures__/game-scores';
import { parseCSVWithLines } from '../parse';
import { autoDetectMapping } from '../mapping-engine';
import type { ParsedImportFile } from '../types';
import { HTO_BATTING_CSV, HTO_PITCHING_CSV } from '../__fixtures__/home-team-online';

const SEASON = { seasonYear: 2009, seasonLabel: 'Summer 2009' };

function parseOne(name: string, csv: string): ParsedImportFile {
  const parsed = homeTeamAdapter.detectAndParse([{ name, bytes: csv }]);
  expect(parsed.files).toHaveLength(1);
  return parsed.files[0];
}

function mappingFor(file: ParsedImportFile) {
  return autoDetectMapping(file.columns, homeTeamAdapter.aliasesFor(file.category, file.statKind));
}

describe('homeTeamAdapter.detectAndParse', () => {
  it('classifies a Home Team Online batting export as batting player stats', () => {
    const file = parseOne('MSBL_Summer_2009_Batting_Stats.csv', HTO_BATTING_CSV);
    expect(file).toMatchObject({ category: 'player_stats', statKind: 'batting' });
    expect(file.rows).toHaveLength(4);
  });

  it('classifies a Home Team Online pitching export as pitching player stats', () => {
    const file = parseOne('MSBL_Summer_2009_Pitching_Stats.csv', HTO_PITCHING_CSV);
    expect(file).toMatchObject({ category: 'player_stats', statKind: 'pitching' });
  });

  it('keeps each uploaded file separate so batting and pitching get their own mapping', () => {
    const parsed = homeTeamAdapter.detectAndParse([
      { name: 'batting.csv', bytes: HTO_BATTING_CSV },
      { name: 'pitching.csv', bytes: HTO_PITCHING_CSV },
    ]);
    expect(parsed.files.map((f) => [f.fileName, f.statKind])).toEqual([
      ['batting.csv', 'batting'],
      ['pitching.csv', 'pitching'],
    ]);
    expect(parsed.detectedCategories).toEqual(['player_stats']);
  });

  it('classifies a roster file and a standings file', () => {
    const parsed = homeTeamAdapter.detectAndParse([
      { name: 'roster.csv', bytes: 'Number,Last,First,Position\n7,Lovelace,Ada,SS' },
      { name: 'teams.csv', bytes: 'Team,GP,W,L,T,RF,RA\nComets,20,14,6,0,142,98' },
    ]);
    expect(parsed.files.map((f) => f.category)).toEqual(['rosters', 'team_stats']);
  });

  it('skips files it cannot read and says why', () => {
    const parsed = homeTeamAdapter.detectAndParse([
      { name: 'notes.csv', bytes: 'Foo,Bar\n1,2' },
      { name: 'box.xml', bytes: '<game />' },
    ]);
    expect(parsed.files).toHaveLength(0);
    expect(parsed.skippedFiles.map((f) => f.fileName)).toEqual(['notes.csv', 'box.xml']);
  });
});

describe('homeTeamAdapter mapping proposals', () => {
  it('maps every batting column to its batting field', () => {
    const mapping = mappingFor(parseOne('batting.csv', HTO_BATTING_CSV));
    expect(mapping).toEqual({
      No: 'jerseyNumber',
      Name: 'fullName',
      Team: 'teamName',
      G: 'gamesPlayed',
      PA: 'bat_pa',
      AB: 'bat_ab',
      R: 'bat_r',
      H: 'bat_h',
      '2B': 'bat_2b',
      '3B': 'bat_3b',
      HR: 'bat_hr',
      RBI: 'bat_rbi',
      HBP: 'bat_hbp',
      BB: 'bat_bb',
      SO: 'bat_so',
      SacB: 'bat_sh',
      SacF: 'bat_sf',
      SB: 'bat_sb',
      CS: 'bat_cs',
      AVG: 'check_avg',
      OBP: 'check_obp',
      SLG: 'check_slg',
      OPS: 'check_ops',
    });
  });

  it('maps the pitching file’s H, R, HR, BB, SO and HBP to pitching fields, not batting', () => {
    const mapping = mappingFor(parseOne('pitching.csv', HTO_PITCHING_CSV));
    expect(mapping).toEqual({
      No: 'jerseyNumber',
      Name: 'fullName',
      Team: 'teamName',
      G: 'pit_g',
      GS: 'pit_gs',
      CG: 'pit_cg',
      W: 'pit_w',
      L: 'pit_l',
      SV: 'pit_sv',
      SVO: 'pit_svo',
      INN: 'pit_ip',
      BF: 'pit_bf',
      H: 'pit_h',
      R: 'pit_r',
      ER: 'pit_er',
      HR: 'pit_hr',
      HBP: 'pit_hbp',
      BB: 'pit_bb',
      IBB: 'pit_ibb',
      SO: 'pit_so',
      WHIP: 'check_whip',
      WP: 'pit_wp',
      OBA: 'check_oba',
      ERA: 'rate_era',
    });
  });

  it('offers every player-stat field for manual correction', () => {
    const options = homeTeamAdapter.fieldOptions('player_stats');
    expect(options).toEqual(expect.arrayContaining(['teamName', 'bat_sb', 'pit_g', 'pit_ip', 'fld_e']));
  });

  it('offers the rate fields in the player-stat field list', () => {
    expect(homeTeamAdapter.fieldOptions('player_stats')).toEqual(
      expect.arrayContaining(['rate_era', 'check_obp', 'check_slg', 'check_ops', 'check_oba']),
    );
  });

  it('maps an "Opp Avg" or BAA column to the opponent average check', () => {
    const csv = ['Name,INN,H,BF,Opp Avg', 'Ada,6.1,6,33,.240'].join('\n');
    expect(mappingFor(parseOne('pitching.csv', csv))['Opp Avg']).toBe('check_oba');
    const baa = ['Name,INN,H,BF,BAA', 'Ada,6.1,6,33,.240'].join('\n');
    expect(mappingFor(parseOne('pitching.csv', baa)).BAA).toBe('check_oba');
  });
});

describe('homeTeamAdapter.normalizePlayerStat', () => {
  it('normalizes a batting season line with its team', () => {
    const file = parseOne('batting.csv', HTO_BATTING_CSV);
    const row = homeTeamAdapter.normalizePlayerStat(file.rows[1], mappingFor(file), SEASON);
    expect(row).toEqual({
      externalPlayerId: null,
      externalGameId: null,
      playerName: 'Ada Lovelace',
      firstName: 'Ada',
      lastName: 'Lovelace',
      nameNote: null,
      jerseyNumber: 5,
      sourceTeam: 'Rockets',
      sourceTeamMarked: false,
      seasonYear: 2009,
      seasonLabel: 'Summer 2009',
      gameDate: null,
      opponentLabel: null,
      isSeasonSummary: true,
      gamesPlayed: 17,
      batting: {
        pa: 74, ab: 45, r: 18, h: 20, '2b': 0, '3b': 2, hr: 1, rbi: 13,
        hbp: 3, bb: 17, so: 7, sh: 2, sf: 7, sb: 2, cs: 0,
      },
      published: { avg: 0.444, obp: 0.556, slg: 0.6, ops: 1.156 },
    });
  });

  it('strips the asterisk from a team and remembers it', () => {
    const file = parseOne('batting.csv', HTO_BATTING_CSV);
    const row = homeTeamAdapter.normalizePlayerStat(file.rows[2], mappingFor(file), SEASON);
    expect(row).toMatchObject({ sourceTeam: 'Rockets', sourceTeamMarked: true });
  });

  it('splits a "(Coach)" note off the name', () => {
    const file = parseOne('batting.csv', HTO_BATTING_CSV);
    const row = homeTeamAdapter.normalizePlayerStat(file.rows[3], mappingFor(file), SEASON);
    expect(row).toMatchObject({ playerName: 'Grace Hopper', nameNote: 'Coach', jerseyNumber: 12 });
  });

  it('keeps a one-word name and a blank jersey number', () => {
    const file = parseOne('batting.csv', HTO_BATTING_CSV);
    const row = homeTeamAdapter.normalizePlayerStat(file.rows[0], mappingFor(file), SEASON);
    expect(row).toMatchObject({ playerName: 'Zed', lastName: 'Zed', jerseyNumber: null });
  });

  it('normalizes a pitching season line, innings in baseball notation', () => {
    const file = parseOne('pitching.csv', HTO_PITCHING_CSV);
    const row = homeTeamAdapter.normalizePlayerStat(file.rows[0], mappingFor(file), SEASON);
    expect(row).toMatchObject({
      playerName: 'Ada Lovelace',
      sourceTeam: 'Rockets',
      gamesPlayed: null,
      pitching: {
        g: 3, gs: 3, cg: 0, w: 0, l: 2, sv: 0, svo: 0, ipOuts: 19, bf: 33,
        h: 6, r: 8, er: 6, hr: 0, hbp: 2, bb: 6, ibb: 0, so: 3, wp: 1,
      },
      published: { whip: 1.89, oba: 0.24, era: 8.53 },
    });
    expect(row?.published).toEqual({ whip: 1.89, oba: 0.24, era: 8.53 });
    expect(row?.batting).toBeUndefined();
  });

  it('leaves innings out when INN is blank', () => {
    const file = parseOne('pitching.csv', HTO_PITCHING_CSV);
    const row = homeTeamAdapter.normalizePlayerStat(file.rows[1], mappingFor(file), SEASON);
    expect(row?.pitching?.ipOuts).toBeUndefined();
    expect(row?.pitching).toMatchObject({ bf: 2, bb: 2, r: 1 });
  });
});

describe('homeTeamAdapter.normalizeRoster', () => {
  it('maps a roster row including DOB and grad year', () => {
    const file = parseOne(
      'roster.csv',
      ['Number,Last,First,Position,Bats,Throws,DOB,Grad Year', '7,Lovelace,Ada,SS,R,R,2008-12-10,2026'].join('\n'),
    );
    expect(homeTeamAdapter.normalizeRoster(file.rows[0], mappingFor(file))).toEqual({
      externalPlayerId: null,
      firstName: 'Ada',
      lastName: 'Lovelace',
      jerseyNumber: 7,
      primaryPosition: 'SS',
      bats: 'R',
      throws: 'R',
      dateOfBirth: '2008-12-10',
      graduationYear: 2026,
    });
  });
});

describe('homeTeamAdapter.normalizeTeamStat', () => {
  it('maps a team record row', () => {
    const file = parseOne('teams.csv', 'Team,GP,W,L,T,RF,RA\nComets*,20,14,6,0,142,98');
    expect(homeTeamAdapter.normalizeTeamStat(file.rows[0], mappingFor(file), SEASON)).toMatchObject({
      teamName: 'Comets',
      wins: 14,
      losses: 6,
      ties: 0,
      runsFor: 142,
      runsAgainst: 98,
      isSeasonSummary: true,
    });
  });
});

describe('a standings export with a combined Record column', () => {
  const STANDINGS = [
    'Team,Record,Win %,GB,Home,Away,RF,RA,Last 10,Streak',
    'Isotopes,16-2,.889,-,9-0,7-2,183,48,9-1,Lost 1',
    'Twins,13-4-1,.750,2.5,7-2,6-2-1,173,71,7-3,Won 3',
  ].join('\n');

  it('is recognized as team standings', () => {
    expect(parseOne('naba_standings.csv', STANDINGS).category).toBe('team_stats');
  });

  it('is recognized by any record header the importer maps', () => {
    expect(parseOne('overall.csv', 'Team,Overall\nComets,10-5').category).toBe('team_stats');
    expect(parseOne('wlt.csv', 'Team,WLT\nComets,10-5-1').category).toBe('team_stats');
  });

  it('maps Record, Home, Away, Last 10 and the runs, and never Win %, GB or Streak', () => {
    expect(mappingFor(parseOne('naba_standings.csv', STANDINGS))).toEqual({
      Team: 'teamName',
      Record: 'record',
      Home: 'homeRecord',
      Away: 'awayRecord',
      RF: 'runsFor',
      RA: 'runsAgainst',
      'Last 10': 'last10Record',
    });
    expect(homeTeamAdapter.fieldOptions('team_stats')).not.toContain('streak');
  });

  it('reads wins, losses and ties from the record, with games played their sum', () => {
    const file = parseOne('naba_standings.csv', STANDINGS);
    const [isotopes, twins] = file.rows.map((row) =>
      homeTeamAdapter.normalizeTeamStat(row, mappingFor(file), SEASON),
    );

    expect(isotopes).toEqual({
      externalGameId: null,
      teamName: 'Isotopes',
      seasonYear: 2009,
      seasonLabel: 'Summer 2009',
      gameDate: null,
      opponentLabel: null,
      isSeasonSummary: true,
      gamesPlayed: 18,
      wins: 16,
      losses: 2,
      ties: 0,
      runsFor: 183,
      runsAgainst: 48,
      teamStats: {
        home_wins: 9, home_losses: 0, home_ties: 0,
        away_wins: 7, away_losses: 2, away_ties: 0,
        last10_wins: 9, last10_losses: 1, last10_ties: 0,
      },
    });
    expect(twins).toMatchObject({
      gamesPlayed: 18,
      wins: 13,
      losses: 4,
      ties: 1,
      teamStats: expect.objectContaining({ away_wins: 6, away_losses: 2, away_ties: 1, last10_wins: 7 }),
    });
  });

  it('prefers separate W, L and T columns over the record, and skips a record it cannot read', () => {
    const csv = ['Team,W,L,T,Record,Home', 'Comets,10,5,1,9-6,n/a'].join('\n');
    const file = parseOne('standings.csv', csv);
    const row = homeTeamAdapter.normalizeTeamStat(file.rows[0], mappingFor(file), SEASON);

    expect(row).toMatchObject({ wins: 10, losses: 5, ties: 1, gamesPlayed: 16 });
    expect(row?.teamStats).toBeUndefined();
  });
});

describe('ipToOuts', () => {
  it('converts innings-pitched decimal notation to outs', () => {
    expect(ipToOuts('5.2')).toBe(17);
    expect(ipToOuts('6')).toBe(18);
    expect(ipToOuts('0.1')).toBe(1);
    expect(ipToOuts('')).toBeUndefined();
  });
});

describe('historicalImportAdapterFor', () => {
  it('returns the Home Team Online adapter and nothing for unknown platforms', () => {
    expect(historicalImportAdapterFor('home_team')).toBe(homeTeamAdapter);
    expect(historicalImportAdapterFor('gamechanger')).toBeNull();
  });
});

describe('parseCSVWithLines', () => {
  it('gives each row its spreadsheet line across blank lines and quoted line breaks', () => {
    const { rows, lines } = parseCSVWithLines(
      ['Name,Note', 'Ada,one', '', '"Alan","two', 'lines"', 'Grace,three', ''].join('\r\n'),
    );
    expect(rows).toEqual([
      { Name: 'Ada', Note: 'one' },
      { Name: 'Alan', Note: 'two\r\nlines' },
      { Name: 'Grace', Note: 'three' },
    ]);
    expect(lines).toEqual([2, 4, 6]);
  });

  it('counts each of several blank lines once', () => {
    const { rows, lines } = parseCSVWithLines('Name,AB,H\n\n\nAda,1,2\n\nGrace,1,2');
    expect(rows.map((r) => r.Name)).toEqual(['Ada', 'Grace']);
    expect(lines).toEqual([4, 6]);
  });

  it('counts line breaks made of a carriage return alone', () => {
    const { rows, lines } = parseCSVWithLines('Name,AB,H\rAda,1,2\rGrace,1,2');
    expect(rows.map((r) => r.Name)).toEqual(['Ada', 'Grace']);
    expect(lines).toEqual([2, 3]);
  });

  it('keeps a quoted line break inside one row with plain newlines', () => {
    const { lines } = parseCSVWithLines('Name,Note\n"Alan","two\nlines"\n\nGrace,three');
    expect(lines).toEqual([2, 5]);
  });
});

describe('game scores files', () => {
  it('classifies a game scores file as game_scores', () => {
    const file = parseOne('msbl_summer_2009_scores.csv', MSBL_2009_PLAYOFF_SCORES_CSV);
    expect(file.category).toBe('game_scores');
    expect(file.statKind).toBeNull();
    expect(file.rows).toHaveLength(14);
  });

  it('keeps the per-game team export as team_stats', () => {
    const csv = toHomeTeamTeamStatsCsv({
      teamName: 'Comets',
      date: '2009-06-01',
      opponent: 'Rockets',
      wins: 1,
      losses: 0,
      ties: 0,
      runsFor: 5,
      runsAgainst: 3,
    });
    expect(parseOne('team.csv', csv).category).toBe('team_stats');
  });

  it('proposes the game score mapping', () => {
    const file = parseOne('scores.csv', MSBL_2009_PLAYOFF_SCORES_CSV);
    expect(mappingFor(file)).toEqual({
      game_id: 'externalGameId',
      date: 'gameDate',
      time: 'gameTime',
      location: 'location',
      round: 'round',
      team: 'teamName',
      opponent: 'opponentLabel',
      home_away: 'homeAway',
      result: 'result',
      runs: 'runs',
      hits: 'hits',
      errors: 'errors',
    });
    expect(homeTeamAdapter.fieldOptions('game_scores')).toContain('homeAway');
  });

  it('normalizes a game score row', () => {
    const file = parseOne('scores.csv', MSBL_2009_PLAYOFF_SCORES_CSV);
    const mapping = mappingFor(file);
    expect(homeTeamAdapter.normalizeGameScore(file.rows[0], mapping)).toEqual({
      externalGameId: '1',
      teamName: 'Athletics',
      opponentName: 'Isotopes',
      gameDate: '2009-08-12',
      gameTime: '19:00',
      location: 'Storey Park',
      round: 'Playoffs',
      homeAway: 'away',
      result: 'L',
      runs: 9,
      hits: 14,
      errors: 7,
    });
    expect(homeTeamAdapter.normalizeGameScore(file.rows[2], mapping)).toMatchObject({
      teamName: 'Brewers',
      hits: null,
      errors: null,
    });
  });

  it('returns null when the team or opponent is blank', () => {
    const file = parseOne('scores.csv', 'team,opponent,runs\nComets,,4');
    expect(homeTeamAdapter.normalizeGameScore(file.rows[0], mappingFor(file))).toBeNull();
  });

  it('reads home and away spellings', () => {
    const file = parseOne('scores.csv', 'team,opponent,home_away,runs\nA,B,x,1');
    const mapping = mappingFor(file);
    const side = (value: string) =>
      homeTeamAdapter.normalizeGameScore({ ...file.rows[0], home_away: value }, mapping)?.homeAway;
    for (const value of ['H', 'home', 'Home']) expect(side(value)).toBe('home');
    for (const value of ['A', 'away', 'V', 'visitor']) expect(side(value)).toBe('away');
    expect(side('x')).toBeNull();
  });

  it('parses game times', () => {
    expect(parseGameTime('19:00')).toBe('19:00');
    expect(parseGameTime('7:00 PM')).toBe('19:00');
    expect(parseGameTime('7:05pm')).toBe('19:05');
    expect(parseGameTime('12:00 AM')).toBe('00:00');
    expect(parseGameTime('noon')).toBeNull();
    expect(parseGameTime('')).toBeNull();
  });

  it('names game scores in the skip message', () => {
    const parsed = homeTeamAdapter.detectAndParse([{ name: 'x.csv', bytes: 'foo,bar\n1,2' }]);
    expect(parsed.skippedFiles[0].reason).toContain('game scores');
  });

  it('reads an impossible date as no date', () => {
    const file = parseOne('scores.csv', 'date,team,opponent,runs\n2/30/2009,A,B,1\n13/05/2009,A,B,1\n2009-02-28,A,B,1');
    const mapping = mappingFor(file);
    expect(file.rows.map((row) => homeTeamAdapter.normalizeGameScore(row, mapping)?.gameDate)).toEqual([
      null,
      null,
      '2009-02-28',
    ]);
  });
});

