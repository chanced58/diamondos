import { DEFAULT_LEADER_CONFIG, mergeWithThemeDefaults } from '@baseball/shared';
import { enabledSections, qualifierBasisFor } from '../league-context';
import { leagueStatsHref } from '../stats-href';

const standing = (key: string, games: number, opponent = false) => ({
  team_id: opponent ? null : key,
  opponent_team_id: opponent ? key : null,
  wins: games,
  losses: 0,
  ties: 0,
});
const player = (team: string | null, pa: number, ipOuts = 0) => ({
  team_id: team,
  opponent_team_id: null,
  plate_appearances: pa,
  innings_pitched_outs: ipOuts,
});

describe('qualifierBasisFor', () => {
  it('falls back to defaults on malformed config', () => {
    const r = qualifierBasisFor({
      gameStandings: [standing('a', 1)],
      allStandings: [standing('a', 1)],
      players: [],
      leaderConfigRaw: { custom: 'nope' },
      level: null,
    });
    expect(r.leaderConfig).toEqual(DEFAULT_LEADER_CONFIG);
  });

  it("holds a short team's players to their own games, not the league's most", () => {
    const standings = [standing('a', 14), standing('b', 10)];
    // 10 batters; top 40% → 4th highest PA = 6, below both floors.
    const players = [
      player('a', 11), player('b', 11), player('a', 6), player('b', 6),
      player('a', 5), player('b', 5), player('a', 4), player('b', 3), player('a', 2), player('b', 1),
    ];
    const { minsFor } = qualifierBasisFor({
      gameStandings: standings, allStandings: standings, players, leaderConfigRaw: {}, level: 'high_school',
    });
    expect(minsFor(player('b', 11)).paMin).toBe(10);
    expect(minsFor(player('a', 11)).paMin).toBe(14);
  });

  it("rates players over their own team's games, so a team that lost games to rain is on equal footing", () => {
    const standings = [standing('a', 10), standing('b', 5)];
    // Both teams' players bat 4, 3 and 1 times a game; ceil(0.4 × 6) = 3rd best rate = 3 PA a game.
    const players = [player('a', 40), player('a', 30), player('a', 10), player('b', 20), player('b', 15), player('b', 5)];
    const { minsFor } = qualifierBasisFor({
      gameStandings: standings, allStandings: standings, players, leaderConfigRaw: {}, level: null,
    });
    expect(minsFor(player('a', 0)).paMin).toBe(30);
    expect(minsFor(player('b', 0)).paMin).toBe(15);
  });

  it('matches an opponent team by opponent_team_id, capped at the league games', () => {
    const gameStandings = [standing('a', 8)];
    const allStandings = [standing('a', 8), standing('opp', 12, true)];
    const { minsFor } = qualifierBasisFor({
      gameStandings, allStandings, players: [], leaderConfigRaw: {}, level: null,
    });
    expect(minsFor({ team_id: null, opponent_team_id: 'opp' }).paMin).toBe(8);
  });

  it('uses the league games for a player whose team has no standings row', () => {
    const standings = [standing('a', 14), standing('b', 10)];
    const { minsFor } = qualifierBasisFor({
      gameStandings: standings, allStandings: standings, players: [], leaderConfigRaw: {}, level: null,
    });
    expect(minsFor({ team_id: 'gone', opponent_team_id: null }).paMin).toBe(14);
  });

  it('puts the percentile cutoff above the floor when the league plays a lot', () => {
    const standings = [standing('a', 5)];
    const players = [player('a', 20), player('a', 18), player('a', 4)];
    const { minsFor } = qualifierBasisFor({
      gameStandings: standings, allStandings: standings, players, leaderConfigRaw: {}, level: null,
    });
    expect(minsFor(player('a', 4)).paMin).toBe(18); // ceil(0.4 × 3) = 2nd highest
  });

  it('has no minimum with no games and no players', () => {
    const { minsFor } = qualifierBasisFor({
      gameStandings: [], allStandings: [], players: [], leaderConfigRaw: undefined, level: null,
    });
    expect(minsFor({ team_id: 'a', opponent_team_id: null })).toEqual({ paMin: 0, ipOutsMin: 0 });
  });
});

describe('enabledSections', () => {
  it('omits disabled ids', () => {
    const theme = mergeWithThemeDefaults({ sections: [{ id: 'recent', enabled: false }] });
    const s = enabledSections(theme);
    expect(s.has('recent')).toBe(false);
    expect(s.has('hero')).toBe(true);
  });
});

describe('leagueStatsHref', () => {
  it('builds with season and tab', () => {
    expect(leagueStatsHref('my-league', '2026 Spring', 'pitching')).toBe(
      '/l/my-league/stats?season=2026%20Spring&tab=pitching',
    );
  });
  it('omits absent params', () => {
    expect(leagueStatsHref('my-league')).toBe('/l/my-league/stats');
    expect(leagueStatsHref('my-league', undefined, 'teams')).toBe('/l/my-league/stats?tab=teams');
  });
});
