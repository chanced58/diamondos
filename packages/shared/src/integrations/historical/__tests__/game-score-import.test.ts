import { homeTeamAdapter } from '../home-team-adapter';
import { autoDetectMapping } from '../mapping-engine';
import { buildGameScores, isPlayoffRound } from '../game-score-import';
import { MSBL_2009_PLAYOFF_SCORES_CSV } from '../__fixtures__/game-scores';

const SEASON = { seasonYear: 2009, seasonLabel: 'Summer 2009' };
const HEADER = 'game_id,date,time,location,round,team,opponent,home_away,result,runs,hits,errors';

function games(csv: string, name = 'scores.csv') {
  const parsed = homeTeamAdapter.detectAndParse([{ name, bytes: csv }]);
  expect(parsed.files).toHaveLength(1);
  const file = parsed.files[0];
  const mapping = autoDetectMapping(file.columns, homeTeamAdapter.aliasesFor(file.category, file.statKind));
  const rows = file.rows.map((row) => homeTeamAdapter.normalizeGameScore(row, mapping));
  return buildGameScores(file, rows, SEASON);
}

function scores(...lines: string[]) {
  return games([HEADER, ...lines].join('\n'));
}

describe('buildGameScores', () => {
  it('pairs the sample file into seven playoff games', () => {
    const result = games(MSBL_2009_PLAYOFF_SCORES_CSV, 'msbl_summer_2009_scores.csv');
    expect(result.games).toHaveLength(7);
    expect(result.games[0]).toEqual({
      externalGameId: 'msbl_summer_2009_scores.csv#1',
      seasonYear: 2009,
      seasonLabel: 'Summer 2009',
      gameDate: '2009-08-12',
      gameTime: '19:00',
      location: 'Storey Park',
      round: 'Playoffs',
      isPlayoff: true,
      isForfeit: false,
      outcome: 'home',
      home: { sourceTeam: 'Isotopes', sourceTeamKey: 'isotopes', runs: 10, hits: 12, errors: 1 },
      away: { sourceTeam: 'Athletics', sourceTeamKey: 'athletics', runs: 9, hits: 14, errors: 7 },
      sourceFile: 'msbl_summer_2009_scores.csv',
    });
    expect(result.games[1]).toMatchObject({
      outcome: 'away',
      home: { sourceTeam: 'Pirates', runs: 4, hits: null, errors: null },
      away: { sourceTeam: 'Brewers', runs: 16, hits: null, errors: null },
    });
    expect(result.counts).toEqual({ regularSeason: 0, playoffs: 7, forfeits: 0, notPlayed: 0, leftOut: 0 });
    expect(result.issues).toEqual([]);
  });

  it('treats Regular Season and blank rounds as regular season', () => {
    expect(isPlayoffRound('Regular Season')).toBe(false);
    expect(isPlayoffRound(null)).toBe(false);
    expect(isPlayoffRound('  ')).toBe(false);
    expect(isPlayoffRound('regular')).toBe(false);
    expect(isPlayoffRound('Playoffs')).toBe(true);
    expect(isPlayoffRound('Championship')).toBe(true);
    const result = scores(
      '1,2009-06-01,19:00,Park,Regular Season,A,B,away,L,1,,',
      '1,2009-06-01,19:00,Park,Regular Season,B,A,home,W,2,,',
    );
    expect(result.games[0].isPlayoff).toBe(false);
    expect(result.counts.regularSeason).toBe(1);
  });

  it('pairs rows whose names differ only in case, spaces or an asterisk', () => {
    const result = scores(
      '1,2009-06-01,,,,Isotopes ,Athletics,away,L,1,,',
      '1,2009-06-01,,,,athletics,isotopes*,home,W,2,,',
    );
    expect(result.games).toHaveLength(1);
    expect(result.games[0]).toMatchObject({
      home: { sourceTeam: 'athletics', sourceTeamKey: 'athletics' },
      away: { sourceTeam: 'Isotopes', sourceTeamKey: 'isotopes' },
    });
  });

  it("leaves out a game whose other row is missing", () => {
    const result = scores('7,2009-06-01,,,,A,B,away,L,1,,');
    expect(result.games).toEqual([]);
    expect(result.counts.leftOut).toBe(1);
    expect(result.issues).toHaveLength(1);
    expect(result.issues[0]).toMatchObject({ severity: 'warning', line: 2 });
    expect(result.issues[0].message).toContain('7');
    expect(result.issues[0].message).toContain('missing');
  });

  it('leaves out a game with three rows', () => {
    const result = scores(
      '1,2009-06-01,,,,A,B,away,L,1,,',
      '1,2009-06-01,,,,B,A,home,W,2,,',
      '1,2009-06-01,,,,B,A,home,W,2,,',
    );
    expect(result.games).toEqual([]);
    expect(result.counts.leftOut).toBe(1);
    expect(result.issues[0].severity).toBe('warning');
  });

  it("leaves out rows whose names don't cross-match", () => {
    const result = scores('1,2009-06-01,,,,A,B,away,L,1,,', '1,2009-06-01,,,,C,A,home,W,2,,');
    expect(result.games).toEqual([]);
    expect(result.counts.leftOut).toBe(1);
    expect(result.issues[0].severity).toBe('warning');
  });

  it('takes the second row as home when home and away are unclear', () => {
    const result = scores('1,2009-06-01,,,,A,B,home,L,1,,', '1,2009-06-01,,,,B,A,home,W,2,,');
    expect(result.games[0]).toMatchObject({ home: { sourceTeam: 'B' }, away: { sourceTeam: 'A' } });
    expect(result.issues).toHaveLength(1);
    expect(result.issues[0].message).toContain('home and away unclear');
  });

  it('reads home and away from the column, whichever row comes first', () => {
    const result = scores('1,2009-06-01,,,,B,A,home,W,2,,', '1,2009-06-01,,,,A,B,away,L,1,,');
    expect(result.games[0]).toMatchObject({ home: { sourceTeam: 'B' }, away: { sourceTeam: 'A' } });
    expect(result.issues).toEqual([]);
  });

  it('decides by runs and warns when the result disagrees', () => {
    const result = scores('1,2009-06-01,,,,A,B,away,W,3,,', '1,2009-06-01,,,,B,A,home,L,5,,');
    expect(result.games[0].outcome).toBe('home');
    expect(result.issues).toHaveLength(1);
    expect(result.issues[0].severity).toBe('warning');
  });

  it('records a tie on equal runs', () => {
    const result = scores('1,2009-06-01,,,,A,B,away,T,4,,', '1,2009-06-01,,,,B,A,home,T,4,,');
    expect(result.games[0].outcome).toBe('tie');
    expect(result.issues).toEqual([]);
  });

  it('uses the result when runs are blank', () => {
    const result = scores('1,2009-06-01,,,,A,B,away,W,,,', '1,2009-06-01,,,,B,A,home,L,,,');
    expect(result.games[0]).toMatchObject({ outcome: 'away', home: { runs: null }, away: { runs: null } });
    const conflicting = scores('1,2009-06-01,,,,A,B,away,W,,,', '1,2009-06-01,,,,B,A,home,W,,,');
    expect(conflicting.games).toEqual([]);
    expect(conflicting.counts.leftOut).toBe(1);
    expect(conflicting.issues[0].severity).toBe('warning');
  });

  it('counts a forfeit as a win and loss with no score', () => {
    const fw = scores('1,2009-06-01,,,,A,B,away,FW,7,,', '1,2009-06-01,,,,B,A,home,FL,0,,');
    expect(fw.games[0]).toMatchObject({
      isForfeit: true,
      outcome: 'away',
      home: { runs: null },
      away: { runs: null },
    });
    expect(fw.counts.forfeits).toBe(1);

    const bare = scores('1,2009-06-01,,,,A,B,away,Forfeit,,,', '1,2009-06-01,,,,B,A,home,L,,,');
    expect(bare.games[0]).toMatchObject({ isForfeit: true, outcome: 'away' });

    const unknown = scores('1,2009-06-01,,,,A,B,away,F,,,', '1,2009-06-01,,,,B,A,home,F,,,');
    expect(unknown.games).toEqual([]);
    expect(unknown.counts).toMatchObject({ leftOut: 1, forfeits: 0 });
    expect(unknown.issues[0].severity).toBe('warning');
  });

  it('skips unplayed games quietly', () => {
    const blank = scores('1,2009-06-01,,,,A,B,away,,,,', '1,2009-06-01,,,,B,A,home,,,,');
    expect(blank.games).toEqual([]);
    expect(blank.counts.notPlayed).toBe(1);
    expect(blank.issues).toEqual([]);
    for (const word of ['PPD', 'Postponed', 'Cancelled', 'Rainout', 'Suspended']) {
      const result = scores(`1,2009-06-01,,,,A,B,away,${word},,,`, `1,2009-06-01,,,,B,A,home,${word},,,`);
      expect(result.games).toEqual([]);
      expect(result.counts).toMatchObject({ notPlayed: 1, leftOut: 0 });
      expect(result.issues).toEqual([]);
    }
  });

  it('keeps game ids from two files apart', () => {
    const lines = ['1,2009-06-01,,,,A,B,away,L,1,,', '1,2009-06-01,,,,B,A,home,W,2,,'];
    const first = games([HEADER, ...lines].join('\n'), 'june.csv');
    const second = games([HEADER, ...lines].join('\n'), 'july.csv');
    expect(first.games[0].externalGameId).toBe('june.csv#1');
    expect(second.games[0].externalGameId).toBe('july.csv#1');
  });

  it('pairs by date, time and teams without a game id column', () => {
    const result = games(
      [
        'date,time,team,opponent,home_away,runs',
        '2009-06-01,19:00,A,B,away,1',
        '2009-06-01,19:00,B,A,home,2',
        '2009-06-02,19:00,A,B,away,5',
        '2009-06-02,19:00,B,A,home,3',
      ].join('\n'),
    );
    expect(result.games).toHaveLength(2);
    expect(result.games.map((g) => g.outcome)).toEqual(['home', 'away']);
    expect(result.games[0].externalGameId).toBe('scores.csv#2009-06-01|19:00|a|b');
  });

  it('notes a game outside the season year', () => {
    const result = scores('1,2010-06-01,,,,A,B,away,L,1,,', '1,2010-06-01,,,,B,A,home,W,2,,');
    expect(result.games).toHaveLength(1);
    expect(result.issues).toHaveLength(1);
    expect(result.issues[0].severity).toBe('note');
  });

  it('skips a TBD or TBA game quietly instead of recording a tie', () => {
    for (const word of ['TBD', 'TBA', '-']) {
      const result = scores(`1,2009-06-01,,,,A,B,away,${word},,,`, `1,2009-06-01,,,,B,A,home,${word},,,`);
      expect(result.games).toEqual([]);
      expect(result.counts).toMatchObject({ notPlayed: 1, leftOut: 0 });
      expect(result.issues).toEqual([]);
    }
  });

  it('reads whole-word results, not any text starting with W, L or T', () => {
    const words = scores('1,2009-06-01,,,,A,B,away,Won,,,', '1,2009-06-01,,,,B,A,home,Lost,,,');
    expect(words.games[0].outcome).toBe('away');
    const washout = scores('1,2009-06-01,,,,A,B,away,Washout,,,', '1,2009-06-01,,,,B,A,home,Lost,,,');
    expect(washout.games).toEqual([]);
    expect(washout.counts.leftOut).toBe(1);
  });

  it('warns about a lone row even when it has no score', () => {
    const result = scores('7,2009-06-01,,,,A,B,away,,,,');
    expect(result.games).toEqual([]);
    expect(result.counts).toMatchObject({ leftOut: 1, notPlayed: 0 });
    expect(result.issues[0].message).toContain('missing');
  });

  it("leaves out a game whose rows disagree on whether it's a playoff game", () => {
    const result = scores(
      '1,2009-06-01,,,Regular Season,A,B,away,L,1,,',
      '1,2009-06-01,,,Playoffs,B,A,home,W,2,,',
    );
    expect(result.games).toEqual([]);
    expect(result.counts.leftOut).toBe(1);
    expect(result.issues[0].severity).toBe('warning');
    const oneRound = scores('1,2009-06-01,,,,A,B,away,L,1,,', '1,2009-06-01,,,Playoffs,B,A,home,W,2,,');
    expect(oneRound.games[0].isPlayoff).toBe(true);
  });
  it('keeps a home or away that only one row gives', () => {
    const homeFirst = scores('1,2009-06-01,,,,A,B,home,W,5,,', '1,2009-06-01,,,,B,A,,L,2,,');
    expect(homeFirst.games[0]).toMatchObject({ outcome: 'home', home: { sourceTeam: 'A' }, away: { sourceTeam: 'B' } });
    expect(homeFirst.issues).toEqual([]);

    const awaySecond = scores('1,2009-06-01,,,,A,B,,W,5,,', '1,2009-06-01,,,,B,A,away,L,2,,');
    expect(awaySecond.games[0]).toMatchObject({ home: { sourceTeam: 'A' }, away: { sourceTeam: 'B' } });
    expect(awaySecond.issues).toEqual([]);

    const neither = scores('1,2009-06-01,,,,A,B,,W,5,,', '1,2009-06-01,,,,B,A,,L,2,,');
    expect(neither.games[0]).toMatchObject({ home: { sourceTeam: 'B' }, away: { sourceTeam: 'A' } });
    expect(neither.issues[0].message).toContain('home and away unclear');
  });

  it('warns when two playoff rows name different rounds, keeping the first', () => {
    const result = scores(
      '1,2009-08-12,,,Semifinal,A,B,away,L,1,,',
      '1,2009-08-12,,,Final,B,A,home,W,2,,',
    );
    expect(result.games[0]).toMatchObject({ round: 'Semifinal', isPlayoff: true });
    expect(result.issues).toHaveLength(1);
    expect(result.issues[0]).toMatchObject({ severity: 'warning' });
    expect(result.issues[0].message).toContain('"Semifinal"');
    expect(result.issues[0].message).toContain('"Final"');

    const sameName = scores('1,2009-08-12,,,Semifinal,A,B,away,L,1,,', '1,2009-08-12,,,semifinal ,B,A,home,W,2,,');
    expect(sameName.issues).toEqual([]);
  });

  it('leaves out a game whose runs are not a whole number from 0 up', () => {
    for (const bad of ['3.5', '-1', '40000', '3x']) {
      const result = scores(`1,2009-06-01,,,,A,B,away,L,${bad},,`, '1,2009-06-01,,,,B,A,home,W,3,,');
      expect(result.games).toEqual([]);
      expect(result.counts.leftOut).toBe(1);
      expect(result.issues[0].severity).toBe('warning');
      expect(result.issues[0].message).toContain(`"${bad}"`);
    }
  });

  it('drops a bad hits or errors value with a warning and keeps the game', () => {
    const result = scores('1,2009-06-01,,,,A,B,away,L,0,2.5,1', '1,2009-06-01,,,,B,A,home,W,3,7,-2');
    expect(result.games).toHaveLength(1);
    expect(result.games[0]).toMatchObject({
      away: { runs: 0, hits: null, errors: 1 },
      home: { runs: 3, hits: 7, errors: null },
    });
    expect(result.issues.map((i) => i.severity)).toEqual(['warning', 'warning']);
    expect(result.issues[0].message).toContain('"2.5"');
    expect(result.issues[1].message).toContain('"-2"');
  });
});
