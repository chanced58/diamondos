import { DEFAULT_LEADER_CONFIG, mergeWithThemeDefaults, leaderQualifierMinimums } from '@baseball/shared';
import { enabledSections, qualifierMinsFor } from '../league-context';
import { leagueStatsHref } from '../stats-href';

describe('qualifierMinsFor', () => {
  it('falls back to defaults on malformed config', () => {
    const r = qualifierMinsFor([{ wins: 1, losses: 0, ties: 0 }], { custom: 'nope' }, null);
    expect(r.leaderConfig).toEqual(DEFAULT_LEADER_CONFIG);
  });
  it('uses max of wins+losses+ties as games', () => {
    const rows = [
      { wins: 3, losses: 2, ties: 1 },
      { wins: 5, losses: 4, ties: 1 },
      { wins: 1, losses: 1, ties: 0 },
    ];
    const r = qualifierMinsFor(rows, {}, null);
    const expected = leaderQualifierMinimums(10, DEFAULT_LEADER_CONFIG.qualifierOverrides, null);
    expect({ paMin: r.paMin, ipOutsMin: r.ipOutsMin }).toEqual(expected);
  });
  it('uses zero games with no rows', () => {
    const r = qualifierMinsFor([], undefined, null);
    const expected = leaderQualifierMinimums(0, DEFAULT_LEADER_CONFIG.qualifierOverrides, null);
    expect({ paMin: r.paMin, ipOutsMin: r.ipOutsMin }).toEqual(expected);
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
