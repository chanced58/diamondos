import {
  buildLeaderboard,
  rankLeaderRows,
  percentileCutoff,
  leaderQualifierRule,
  playerQualifierMinimums,
  LEADER_QUALIFIER_SHARE,
  FLOOR_PA_PER_GAME,
  FLOOR_IP_PER_GAME,
  PRO_PA_PER_GAME,
  PRO_IP_PER_GAME,
  type LeaderRow,
  type QualifierRule,
} from '../league-leaderboard';
import { getStatDef } from '../../constants/stat-catalog';

const rows: LeaderRow[] = [
  { id: 'a', name: 'A', value: 0.400, qualifierValue: 1 },
  { id: 'b', name: 'B', value: 0.350, qualifierValue: 30 },
  { id: 'c', name: 'C', value: 0.350, qualifierValue: 30 },
  { id: 'd', name: 'D', value: 0.300, qualifierValue: 30 },
];

describe('buildLeaderboard', () => {
  it('filters below-qualifier rows for rate stats and ranks desc', () => {
    const out = buildLeaderboard(rows, getStatDef('avg'), { minQualifier: 10, limit: 10 });
    expect(out.map((r) => r.id)).toEqual(['b', 'c', 'd']);
    expect(out[0].rank).toBe(1);
  });
  it('assigns tied ranks (1,1,3 style) on equal values', () => {
    const out = buildLeaderboard(rows, getStatDef('avg'), { minQualifier: 10, limit: 10 });
    expect(out[0].rank).toBe(1); expect(out[1].rank).toBe(1); expect(out[2].rank).toBe(3);
  });
  it('sorts asc for asc-direction stats (ERA: lower is better)', () => {
    const eraRows: LeaderRow[] = [
      { id: 'x', name: 'X', value: 1.5, qualifierValue: 20 },
      { id: 'y', name: 'Y', value: 3.0, qualifierValue: 20 },
    ];
    const out = buildLeaderboard(eraRows, getStatDef('era'), { minQualifier: 0, limit: 10 });
    expect(out.map((r) => r.id)).toEqual(['x', 'y']);
  });
  it('respects limit', () => {
    const out = buildLeaderboard(rows, getStatDef('avg'), { minQualifier: 10, limit: 2 });
    expect(out).toHaveLength(2);
  });
  it('does not apply the qualifier filter to counting (non-rate) stats', () => {
    const hrRows: LeaderRow[] = [
      { id: 'a', name: 'A', value: 5, qualifierValue: 1 }, // tiny qualifier, must still rank
      { id: 'b', name: 'B', value: 3, qualifierValue: 1 },
    ];
    const out = buildLeaderboard(hrRows, getStatDef('homeRuns'), { minQualifier: 100, limit: 10 });
    expect(out.map((r) => r.id)).toEqual(['a', 'b']);
  });
});

describe('percentileCutoff', () => {
  it('returns the activity at position ceil(share * active players), highest first', () => {
    // 4 active players; ceil(0.4 * 4) = 2 → the 2nd-highest
    expect(percentileCutoff([30, 20, 10, 5, 0], 0.4)).toBe(20);
  });
  it('defaults to the 40% share', () => {
    expect(LEADER_QUALIFIER_SHARE).toBe(0.4);
    expect(percentileCutoff([30, 20, 10, 5, 0])).toBe(20);
  });
  it('is 0 with no active players', () => {
    expect(percentileCutoff([], 0.4)).toBe(0);
    expect(percentileCutoff([0, 0])).toBe(0);
  });
  it('lets everyone tied at the cutoff in', () => {
    expect(percentileCutoff([10, 10, 10, 2, 1])).toBe(10);
  });
});

describe('leaderQualifierRule', () => {
  // Every player's team has played 10 games, so rates are PA / 10 and outs / 10.
  const players = [
    { pa: 50, ipOuts: 40, teamGames: 10 },
    { pa: 40, ipOuts: 20, teamGames: 10 },
    { pa: 30, ipOuts: 9, teamGames: 10 },
    { pa: 20, ipOuts: 3, teamGames: 10 },
    { pa: 10, ipOuts: 0, teamGames: 10 },
  ];

  it('takes the percentile over PA and outs per own-team game, with the 1 PA / 1 out per game floor below pro', () => {
    expect(FLOOR_PA_PER_GAME).toBe(1);
    expect(FLOOR_IP_PER_GAME).toBeCloseTo(1 / 3);
    const rule = leaderQualifierRule({ leagueGames: 10, players, level: 'high_school' });
    expect(rule.paCutoffPerGame).toBe(4); // 5 batters → 2nd highest rate, 40 / 10
    expect(rule.ipOutsCutoffPerGame).toBe(2); // 4 pitchers → 2nd, 20 / 10
    expect(rule.paPerGame).toBe(1);
    expect(rule.ipPerGame).toBeCloseTo(1 / 3);
    expect(rule.leagueGames).toBe(10);
  });

  it("rates each player over their own team's games, capped at the league games", () => {
    const rule = leaderQualifierRule({
      leagueGames: 10,
      players: [
        { pa: 30, ipOuts: 0, teamGames: 5 }, // 6.0 per game
        { pa: 30, ipOuts: 0, teamGames: 30 }, // capped at 10 → 3.0
        { pa: 20, ipOuts: 0 }, // unknown team → league games → 2.0
      ],
    });
    expect(rule.paCutoffPerGame).toBe(3); // ceil(0.4 × 3) = 2nd highest
  });

  it('treats a missing level as amateur', () => {
    expect(leaderQualifierRule({ leagueGames: 10, players }).paPerGame).toBe(1);
    expect(leaderQualifierRule({ leagueGames: 10, players, level: null }).paCutoffPerGame).toBe(4);
  });

  it("keeps the MLB rate and no percentile for level 'pro'", () => {
    const rule = leaderQualifierRule({ leagueGames: 10, players, level: 'pro' });
    expect(rule.paCutoffPerGame).toBe(0);
    expect(rule.ipOutsCutoffPerGame).toBe(0);
    expect(rule.paPerGame).toBe(PRO_PA_PER_GAME);
    expect(rule.ipPerGame).toBe(PRO_IP_PER_GAME);
  });

  it('lets per-league overrides replace the per-game amount at any level', () => {
    const overrides = { paPerGame: 2, ipPerGame: 0.5 };
    const hs = leaderQualifierRule({ leagueGames: 10, players, overrides, level: 'high_school' });
    expect([hs.paPerGame, hs.ipPerGame, hs.paCutoffPerGame]).toEqual([2, 0.5, 4]);
    const pro = leaderQualifierRule({ leagueGames: 10, players, overrides, level: 'pro' });
    expect([pro.paPerGame, pro.ipPerGame]).toEqual([2, 0.5]);
  });
});

describe('playerQualifierMinimums', () => {
  const rule: QualifierRule = {
    paCutoffPerGame: 0.8,
    ipOutsCutoffPerGame: 0.6,
    paPerGame: 1,
    ipPerGame: 1 / 3,
    leagueGames: 14,
  };

  it("uses the floor over the player's own team games when it is above the cutoff rate", () => {
    const mins = playerQualifierMinimums(rule, 10);
    expect(mins.paMin).toBe(10);
    expect(mins.ipOutsMin).toBe(10);
  });
  it('gives an exact whole-out floor, so a pitcher at exactly one out per game qualifies', () => {
    for (let games = 1; games <= 40; games++) {
      const { ipOutsMin } = playerQualifierMinimums({ ...rule, ipOutsCutoffPerGame: 0, leagueGames: 40 }, games);
      expect(ipOutsMin).toBe(games);
    }
  });
  it('caps own-team games at the league games', () => {
    expect(playerQualifierMinimums(rule, 20).paMin).toBe(14);
  });
  it('uses the league games for a team with no recorded games once the league has played', () => {
    // A player who moved to a team that hasn't played yet still carries their season's PA.
    expect(playerQualifierMinimums(rule, 0).paMin).toBe(14);
    const pro = leaderQualifierRule({ leagueGames: 14, players: [], level: 'pro' });
    expect(playerQualifierMinimums(pro, 0).paMin).toBeCloseTo(43.4);
  });
  it('rates an active player on a zero-game team over the league games', () => {
    const r = leaderQualifierRule({
      leagueGames: 10,
      players: [
        { pa: 40, ipOuts: 0, teamGames: 10 },
        { pa: 30, ipOuts: 0, teamGames: 0 }, // 3.0 per league game, not left out
        { pa: 10, ipOuts: 0, teamGames: 10 },
      ],
    });
    expect(r.paCutoffPerGame).toBe(3); // ceil(0.4 × 3) = 2nd of 4.0, 3.0, 1.0
  });
  it('uses the league games when the team is unknown', () => {
    expect(playerQualifierMinimums(rule, undefined).paMin).toBe(14);
  });
  it("scales the cutoff rate by the player's own games when it is above the floor", () => {
    const hot = { ...rule, paCutoffPerGame: 2.5 };
    expect(playerQualifierMinimums(hot, 10).paMin).toBe(25);
    expect(playerQualifierMinimums(hot, 8).paMin).toBe(20);
  });
  it('is zero in an empty league, so any active player ranks', () => {
    const empty = leaderQualifierRule({ leagueGames: 0, players: [] });
    const mins = playerQualifierMinimums(empty, undefined);
    expect(mins).toEqual({ paMin: 0, ipOutsMin: 0 });
    const out = rankLeaderRows(
      [{ id: 'a', name: 'A', value: 0.333, qualifierValue: 3, qualifierMin: mins.paMin, activity: 3 }],
      getStatDef('avg'),
      0,
    );
    expect(out.map((r) => r.id)).toEqual(['a']);
  });

  // Regression (final review): 6 high-school teams of 12 — 9 regulars at 3.2-4.2
  // PA a game and 3 bench players at 1 — five at 14 games, one at 8 after
  // rainouts. A raw-PA cutoff (50 PA) left the 8-game team with no qualifiers,
  // though its best hitter batted 4.25 times a game.
  it('lets a team that lost games to rainouts qualify its regulars', () => {
    const regularRates = [4.2, 4.1, 4.0, 3.9, 3.7, 3.6, 3.5, 3.3, 3.2];
    const roster = (games: number) => [
      ...regularRates.map((rate) => ({ pa: Math.round(rate * games), ipOuts: 0, teamGames: games })),
      ...[1, 1, 1].map((rate) => ({ pa: rate * games, ipOuts: 0, teamGames: games })),
    ];
    const players = [...roster(14), ...roster(14), ...roster(14), ...roster(14), ...roster(14), ...roster(8)];
    const rainedOut = roster(8);
    const rule = leaderQualifierRule({ leagueGames: 14, players, level: 'high_school' });
    const { paMin } = playerQualifierMinimums(rule, 8);
    expect(rainedOut.filter((p) => p.pa >= paMin).length).toBeGreaterThanOrEqual(4);
    const fullSeason = roster(14);
    const fullMin = playerQualifierMinimums(rule, 14).paMin;
    expect(rainedOut.filter((p) => p.pa >= paMin).length).toBe(fullSeason.filter((p) => p.pa >= fullMin).length);
  });

  // Regression: Idaho 2A, Spring 2026 — 9 pitchers, every team at 14 games. The
  // percentile bar (4th of 9 = 24 outs) keeps a real ERA board with the league's
  // best ERA (0.60 over 11.7 IP) on top, and leaves the one-inning arms off.
  it('keeps a four-pitcher Idaho 2A ERA board led by the 0.60 ERA', () => {
    const ipOuts = [58, 35, 33, 24, 15, 15, 11, 10, 2];
    const era = [9.78, 0.6, 8.91, 14, 12.6, 12.6, 11.45, 33.6, 21];
    const idahoRule = leaderQualifierRule({
      leagueGames: 14,
      players: ipOuts.map((outs) => ({ pa: 0, ipOuts: outs, teamGames: 14 })),
      level: 'high_school',
    });
    const { ipOutsMin } = playerQualifierMinimums(idahoRule, 14);
    expect(ipOutsMin).toBe(24);
    const rows: LeaderRow[] = ipOuts.map((outs, i) => ({
      id: `p${i}`,
      name: `P${i}`,
      value: era[i],
      qualifierValue: outs,
      qualifierMin: ipOutsMin,
    }));
    const board = buildLeaderboard(rows, getStatDef('era'), { minQualifier: 0, limit: 10 });
    expect(board).toHaveLength(4);
    expect(board[0].value).toBe(0.6);
  });
});

describe('rankLeaderRows per-row minimum', () => {
  it("uses each row's qualifierMin over the minQualifier argument", () => {
    const perRow: LeaderRow[] = [
      { id: 'short', name: 'Short', value: 0.5, qualifierValue: 10, qualifierMin: 12 },
      { id: 'ok', name: 'Ok', value: 0.4, qualifierValue: 10, qualifierMin: 8 },
    ];
    expect(rankLeaderRows(perRow, getStatDef('avg'), 0).map((r) => r.id)).toEqual(['ok']);
  });
});

describe('buildLeaderboard teamId passthrough', () => {
  it('preserves the optional teamId on ranked rows', () => {
    const rows: LeaderRow[] = [
      { id: 'p1', name: 'A', value: 0.4, qualifierValue: 30, teamName: 'Reds', teamId: 't1' },
      { id: 'p2', name: 'B', value: 0.3, qualifierValue: 30, teamName: 'Jays', teamId: 't2' },
    ];
    const ranked = buildLeaderboard(rows, getStatDef('avg'), { minQualifier: 0, limit: 10 });
    expect(ranked[0].teamId).toBe('t1');
    expect(ranked[1].teamId).toBe('t2');
  });
});

describe('rankLeaderRows', () => {
  it('excludes rows with activity 0 even when minQualifier is 0', () => {
    const eraRows: LeaderRow[] = [
      { id: 'np', name: 'NP', value: 0, qualifierValue: 0, activity: 0 },
      { id: 'p', name: 'P', value: 3.5, qualifierValue: 9, activity: 9 },
    ];
    const out = rankLeaderRows(eraRows, getStatDef('era'), 0);
    expect(out.map((r) => r.id)).toEqual(['p']);
  });
  it('breaks ties by name', () => {
    const tied: LeaderRow[] = [
      { id: 'z', name: 'Zed', value: 0.35, qualifierValue: 30 },
      { id: 'a', name: 'Amy', value: 0.35, qualifierValue: 30 },
      { id: 'd', name: 'Dan', value: 0.3, qualifierValue: 30 },
    ];
    const out = rankLeaderRows(tied, getStatDef('avg'), 10);
    expect(out.map((r) => r.name)).toEqual(['Amy', 'Zed', 'Dan']);
    expect(out.map((r) => r.rank)).toEqual([1, 1, 3]);
  });
  it('orders tied names by English collation regardless of the default locale', () => {
    const tied: LeaderRow[] = [
      { id: 'z', name: 'Zed', value: 0.35, qualifierValue: 30 },
      { id: 'o', name: 'Ångström', value: 0.35, qualifierValue: 30 },
      { id: 'a', name: 'Adam', value: 0.35, qualifierValue: 30 },
    ];
    const expected = ['Adam', 'Ångström', 'Zed'];
    expect(rankLeaderRows(tied, getStatDef('avg'), 10).map((r) => r.name)).toEqual(expected);
    // Simulate a runtime whose default locale is Swedish (Å sorts after Z): SSR and
    // the browser must still agree, so the order may not follow the default locale.
    // The module builds its collator at load time, so reload it under the stub.
    const RealCollator = Intl.Collator;
    const spy = jest.spyOn(Intl, 'Collator').mockImplementation(((
      locales?: string | string[],
      options?: Intl.CollatorOptions,
    ) => new RealCollator(locales ?? 'sv', options)) as unknown as typeof Intl.Collator);
    try {
      expect(new Intl.Collator().resolvedOptions().locale).toBe('sv');
      expect(new Intl.Collator().compare('Ångström', 'Zed')).toBeGreaterThan(0);
      jest.isolateModules(() => {
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        const fresh = require('../league-leaderboard') as typeof import('../league-leaderboard');
        expect(fresh.rankLeaderRows(tied, getStatDef('avg'), 10).map((r) => r.name)).toEqual(expected);
      });
    } finally {
      spy.mockRestore();
    }
  });
  it('keeps rows without activity (team rows)', () => {
    const teamRows: LeaderRow[] = [{ id: 't', name: 'T', value: 5, qualifierValue: 1 }];
    expect(rankLeaderRows(teamRows, getStatDef('avg'), 0).map((r) => r.id)).toEqual(['t']);
  });
});
