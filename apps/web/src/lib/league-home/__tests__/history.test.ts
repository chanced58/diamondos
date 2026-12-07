import {
  buildHistoryStandings,
  groupPlayoffRounds,
  historySeasons,
  oneCopyPerGame,
  pickHistorySeason,
  sortGames,
  type HistoryGame,
} from '../history';

let nextId = 0;
function game(
  home: [string, number | null],
  away: [string, number | null],
  extra: Partial<HistoryGame> = {},
): HistoryGame {
  nextId += 1;
  const [homeKey, homeRuns] = home;
  const [awayKey, awayRuns] = away;
  const outcome =
    homeRuns !== null && awayRuns !== null
      ? homeRuns > awayRuns
        ? 'home'
        : awayRuns > homeRuns
          ? 'away'
          : 'tie'
      : 'home';
  return {
    id: `g${nextId}`,
    gameDate: '2009-06-01',
    gameTime: '19:00',
    location: null,
    round: 'Regular Season',
    isPlayoff: false,
    isForfeit: false,
    outcome,
    home: { key: homeKey, name: homeKey.toUpperCase(), runs: homeRuns, hits: null, errors: null },
    away: { key: awayKey, name: awayKey.toUpperCase(), runs: awayRuns, hits: null, errors: null },
    ...extra,
  };
}

describe('historySeasons', () => {
  it('lists seasons newest first with their labels', () => {
    expect(
      historySeasons([
        { season_year: 2008, season_label: 'Summer 2008' },
        { season_year: 2009, season_label: 'Summer 2009' },
        { season_year: 2009, season_label: 'Summer 2009' },
        { season_year: 2009, season_label: 'Fall 2009' },
        { season_year: 2007, season_label: null },
      ]),
    ).toEqual([
      { key: '2009-Fall 2009', year: 2009, label: 'Fall 2009' },
      { key: '2009-Summer 2009', year: 2009, label: 'Summer 2009' },
      { key: '2008-Summer 2008', year: 2008, label: 'Summer 2008' },
      { key: '2007', year: 2007, label: '2007' },
    ]);
  });

  it('picks the requested season, else the newest', () => {
    const seasons = historySeasons([
      { season_year: 2008, season_label: 'Summer 2008' },
      { season_year: 2009, season_label: 'Summer 2009' },
    ]);
    expect(pickHistorySeason(seasons, '2008-Summer 2008')?.year).toBe(2008);
    expect(pickHistorySeason(seasons, 'nope')?.year).toBe(2009);
    expect(pickHistorySeason(seasons)?.year).toBe(2009);
  });

  it('returns null with no seasons', () => {
    expect(pickHistorySeason([], '2009')).toBeNull();
  });
});

describe('buildHistoryStandings', () => {
  it('counts regular-season games only', () => {
    const rows = buildHistoryStandings([
      game(['a', 5], ['b', 3]),
      game(['b', 9], ['a', 1], { isPlayoff: true, round: 'Playoffs' }),
    ]);
    expect(rows.map((r) => [r.key, r.wins, r.losses])).toEqual([
      ['a', 1, 0],
      ['b', 0, 1],
    ]);
  });

  it('computes pct, games back and run differential', () => {
    const rows = buildHistoryStandings([
      game(['a', 5], ['b', 3]),
      game(['a', 4], ['c', 4]),
      game(['b', 6], ['c', 2]),
      game(['c', 7], ['a', 1]),
    ]);
    expect(rows).toEqual([
      { key: 'b', name: 'B', gamesPlayed: 2, wins: 1, losses: 1, ties: 0, pct: 0.5, gamesBack: null, rf: 9, ra: 7, diff: 2 },
      { key: 'c', name: 'C', gamesPlayed: 3, wins: 1, losses: 1, ties: 1, pct: 1 / 3, gamesBack: 0, rf: 13, ra: 11, diff: 2 },
      { key: 'a', name: 'A', gamesPlayed: 3, wins: 1, losses: 1, ties: 1, pct: 1 / 3, gamesBack: 0, rf: 10, ra: 14, diff: -4 },
    ]);
    const behind = buildHistoryStandings([game(['a', 5], ['b', 3]), game(['a', 5], ['b', 3]), game(['b', 5], ['a', 3])]);
    expect(behind.map((r) => r.gamesBack)).toEqual([null, 1]);
  });

  it('counts a forfeit or a game without runs in the record but not in runs', () => {
    const rows = buildHistoryStandings([
      game(['a', null], ['b', null], { isForfeit: true, outcome: 'away' }),
      game(['a', null], ['b', null], { outcome: 'home' }),
      game(['a', 3], ['b', 1]),
    ]);
    const a = rows.find((r) => r.key === 'a');
    const b = rows.find((r) => r.key === 'b');
    expect(a).toMatchObject({ gamesPlayed: 3, wins: 2, losses: 1, rf: 3, ra: 1 });
    expect(b).toMatchObject({ gamesPlayed: 3, wins: 1, losses: 2, rf: 1, ra: 3 });
  });

  it('merges two source names mapped to one team', () => {
    const first = game(['a', 5], ['b', 3]);
    const second = game(['c', 2], ['a', 1]);
    second.away.name = 'A (old name)';
    const rows = buildHistoryStandings([first, second]);
    expect(rows.filter((r) => r.key === 'a')).toHaveLength(1);
    expect(rows.find((r) => r.key === 'a')).toMatchObject({ name: 'A', wins: 1, losses: 1 });
  });

  it('orders by wins, then pct, then differential, then name', () => {
    const rows = buildHistoryStandings([
      game(['a', 1], ['x', 0]),
      game(['a', 1], ['y', 0]),
      game(['b', 9], ['z', 0]),
      game(['d', 3], ['v', 0]),
      game(['c', 3], ['w', 0]),
    ]);
    expect(rows.map((r) => r.key).slice(0, 4)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('puts more wins ahead of a better pct, measuring games back from the best record', () => {
    const rows = buildHistoryStandings([
      game(['a', 1], ['x', 0]),
      game(['a', 1], ['x', 0]),
      game(['a', 1], ['x', 0]),
      game(['y', 1], ['a', 0]),
      game(['y', 1], ['a', 0]),
      game(['b', 1], ['z', 0]),
      game(['b', 1], ['z', 0]),
    ]);
    expect(rows.slice(0, 2).map((r) => [r.key, r.wins, r.losses, r.gamesBack])).toEqual([
      ['a', 3, 2, 0.5],
      ['b', 2, 0, null],
    ]);
  });

  it('returns no standings rows for a playoffs-only season', () => {
    expect(buildHistoryStandings([game(['a', 5], ['b', 3], { isPlayoff: true })])).toEqual([]);
  });
});

describe('groupPlayoffRounds', () => {
  it("groups playoffs by round in order of each round's first game", () => {
    const final = game(['a', 1], ['b', 2], { isPlayoff: true, round: 'Final', gameDate: '2009-08-20' });
    const semi1 = game(['a', 1], ['c', 2], { isPlayoff: true, round: 'Semifinal', gameDate: '2009-08-12' });
    const semi2 = game(['b', 1], ['d', 2], { isPlayoff: true, round: 'Semifinal', gameDate: '2009-08-13' });
    const regular = game(['a', 1], ['b', 2]);
    expect(groupPlayoffRounds([final, regular, semi2, semi1])).toEqual([
      { round: 'Semifinal', games: [semi1, semi2] },
      { round: 'Final', games: [final] },
    ]);
  });
});

describe('sortGames', () => {
  it('sorts games without a date or time last', () => {
    const noDate = game(['a', 1], ['b', 2], { gameDate: null, gameTime: null });
    const noTime = game(['a', 1], ['b', 2], { gameDate: '2009-06-01', gameTime: null });
    const late = game(['a', 1], ['b', 2], { gameDate: '2009-06-01', gameTime: '19:00' });
    const early = game(['a', 1], ['b', 2], { gameDate: '2009-06-01', gameTime: '10:00' });
    const nextDay = game(['a', 1], ['b', 2], { gameDate: '2009-06-02', gameTime: '09:00' });
    expect(sortGames([noDate, nextDay, noTime, late, early]).map((g) => g.id)).toEqual([
      early.id,
      late.id,
      noTime.id,
      nextDay.id,
      noDate.id,
    ]);
  });
});

describe('oneCopyPerGame', () => {
  function copy(batchId: string, importedAt: string, extra: Partial<HistoryGame> = {}, externalGameId: string | null = 'scores.csv#1') {
    return { ...game(['iso', 5], ['ath', 2], extra), batchId, importedAt, externalGameId };
  }

  it("keeps only the newest import's copy of a game imported twice", () => {
    const older = copy('b1', '2026-01-01T00:00:00Z');
    const newer = copy('b2', '2026-02-01T00:00:00Z', { home: { key: 'iso', name: 'ISO', runs: 6, hits: null, errors: null } });
    // Home and away swapped in the newer file: still the same game.
    const swapped = copy('b3', '2026-03-01T00:00:00Z', {
      home: { key: 'ath', name: 'ATH', runs: 2, hits: null, errors: null },
      away: { key: 'iso', name: 'ISO', runs: 5, hits: null, errors: null },
    }, 'other.csv#9');
    expect(oneCopyPerGame([older, newer]).map((g) => g.id)).toEqual([newer.id]);
    expect(oneCopyPerGame([swapped, older, newer]).map((g) => g.id)).toEqual([swapped.id]);
    expect(buildHistoryStandings(oneCopyPerGame([older, newer]))[0]).toMatchObject({ gamesPlayed: 1, wins: 1 });
  });

  it('keeps two games of one import on the same day, as a doubleheader', () => {
    const first = copy('b1', '2026-01-01T00:00:00Z', { gameTime: null }, 'scores.csv#1');
    const second = copy('b1', '2026-01-01T00:00:00Z', { gameTime: null }, 'scores.csv#2');
    expect(oneCopyPerGame([first, second])).toHaveLength(2);
  });

  it('tells undated games apart by game id, and keeps different games', () => {
    const undatedOld = copy('b1', '2026-01-01T00:00:00Z', { gameDate: null }, 'scores.csv#7');
    const undatedNew = copy('b2', '2026-02-01T00:00:00Z', { gameDate: null }, 'scores.csv#7');
    const otherDay = copy('b1', '2026-01-01T00:00:00Z', { gameDate: '2009-06-02' }, 'scores.csv#8');
    const otherTime = copy('b2', '2026-02-01T00:00:00Z', { gameTime: '13:00' }, 'scores.csv#9');
    expect(oneCopyPerGame([undatedOld, undatedNew, otherDay, otherTime]).map((g) => g.id)).toEqual([
      undatedNew.id,
      otherDay.id,
      otherTime.id,
    ]);
  });
});
