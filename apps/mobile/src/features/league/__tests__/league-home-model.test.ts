import type { LeagueHomeStandingRow, LeagueTeamPlayerTable } from '@baseball/shared';
import { HOME_STANDINGS_COLUMNS, hasTeamStats, teamPageView, teamPageSections, defaultPlayerSort, formatRecord, formatWinPct, nextPlayerSort, seasonChipLabel, sortPlayerRows } from '../league-home-model';

const table: LeagueTeamPlayerTable = {
  columns: [
    { key: 'pa', label: 'PA', sortDir: 'desc' },
    { key: 'era', label: 'ERA', sortDir: 'asc' },
  ],
  rows: [
    { playerId: 'a', name: 'Ann', optedOut: false, cells: { pa: { value: 10, display: '10' }, era: { value: 3.2, display: '3.20' } } },
    { playerId: 'h', name: 'Hal', optedOut: true, cells: { pa: { value: null, display: '—' }, era: { value: null, display: '—' } } },
    { playerId: 'b', name: 'Bo', optedOut: false, cells: { pa: { value: 25, display: '25' }, era: { value: 1.1, display: '1.10' } } },
    { playerId: 'c', name: 'Cy', optedOut: false, cells: { pa: { value: 10, display: '10' }, era: { value: 5, display: '5.00' } } },
  ],
};
const names = (rows: LeagueTeamPlayerTable['rows']) => rows.map((r) => r.name);

describe('league home model', () => {
  it('should word records and win percentages', () => {
    expect(formatRecord({ wins: 7, losses: 3, ties: 0 })).toBe('7-3');
    expect(formatRecord({ wins: 7, losses: 3, ties: 1 })).toBe('7-3-1');
    expect(formatWinPct({ wins: 3, losses: 1, ties: 0, winPct: 0.75 })).toBe('.750');
    expect(formatWinPct({ wins: 0, losses: 0, ties: 0, winPct: 0 })).toBe('—');
  });

  it('should sort a player table best first, ties by name, hidden players last', () => {
    expect(defaultPlayerSort(table)).toEqual({ key: 'pa', ascending: false });
    expect(names(sortPlayerRows(table.rows, defaultPlayerSort(table)))).toEqual(['Bo', 'Ann', 'Cy', 'Hal']);

    // ERA is best low, so its first tap sorts low to high; Hal stays last either way.
    const era = nextPlayerSort(table, defaultPlayerSort(table), 'era');
    expect(era).toEqual({ key: 'era', ascending: true });
    expect(names(sortPlayerRows(table.rows, era))).toEqual(['Bo', 'Ann', 'Cy', 'Hal']);
    expect(names(sortPlayerRows(table.rows, nextPlayerSort(table, era, 'era')))).toEqual(['Cy', 'Ann', 'Bo', 'Hal']);

    // A visible player without a value sorts after the numbers either way.
    const withGap = [...table.rows, { playerId: 'n', name: 'Ned', optedOut: false, cells: { era: { value: null, display: '—' } } }];
    expect(names(sortPlayerRows(withGap, era)).slice(-2)).toEqual(['Ned', 'Hal']);
    expect(names(sortPlayerRows(withGap, { key: 'era', ascending: false })).slice(-2)).toEqual(['Ned', 'Hal']);

    // Names sort every row, hidden ones included.
    expect(names(sortPlayerRows(table.rows, nextPlayerSort(table, era, 'name')))).toEqual(['Ann', 'Bo', 'Cy', 'Hal']);
  });
});

describe('league home standings columns', () => {
  const row = (streak: string): LeagueHomeStandingRow => ({
    teamId: 't1', name: 'Hawks', wins: 3, losses: 1, ties: 0, winPct: 0.75, runsFor: 20, runsAgainst: 9, streak,
  });
  const streakColumn = HOME_STANDINGS_COLUMNS.find((col) => col.key === 'strk')!;

  it("should show a team's current streak", () => {
    expect(streakColumn.label).toBe('STRK');
    expect(streakColumn.value(row('W3'))).toBe('W3');
  });

  it('should show a dash before the first game', () => {
    expect(streakColumn.value(row(''))).toBe('—');
  });
});

describe('seasonChipLabel', () => {
  it('should mark an imported season and leave the others as named', () => {
    expect(seasonChipLabel('Summer 2009', ['Summer 2009'])).toBe('Summer 2009 (imported)');
    expect(seasonChipLabel('Spring 2026', ['Summer 2009'])).toBe('Spring 2026');
    expect(seasonChipLabel('Spring 2026', undefined)).toBe('Spring 2026');
  });
});

describe('team page stats', () => {
  const empty = { columns: [], rows: [] };
  const page = (over: Record<string, unknown>) => ({ teamStats: [], batting: empty, pitching: empty, ...over }) as never;

  it('should show stats when there are team stats or player rows', () => {
    expect(hasTeamStats(page({ teamStats: [{ key: 'a', label: 'A', display: '1' }] }))).toBe(true);
    expect(hasTeamStats(page({ batting: table }))).toBe(true);
  });

  it('should hide stats when the team stats and both tables are empty', () => {
    expect(hasTeamStats(page({}))).toBe(false);
  });
});

describe('teamPageView', () => {
  const empty = { columns: [], rows: [] };
  const base = { teamStats: [], batting: empty, pitching: empty };
  const players = { ...base, batting: table };

  it('should say no games and hide stats for a team with no games and no players', () => {
    expect(teamPageView({ ...base, hasGames: false, statsShown: true } as never)).toEqual({ showStats: false, noGames: true });
  });

  it('should show stats for a team with games', () => {
    expect(teamPageView({ ...base, hasGames: true, statsShown: true } as never)).toEqual({ showStats: true, noGames: false });
  });

  it('should show stats for imported players with no standings games', () => {
    expect(teamPageView({ ...players, hasGames: false, statsShown: true } as never)).toEqual({ showStats: true, noGames: false });
  });

  it('should hide stats but not claim no games for a hidden-stats team with games', () => {
    expect(teamPageView({ ...base, hasGames: true, statsShown: false } as never)).toEqual({ showStats: false, noGames: false });
  });

  it('should fall back to hasTeamStats when an older web sends neither field', () => {
    expect(teamPageView(players as never)).toEqual({ showStats: true, noGames: false });
    expect(teamPageView(base as never)).toEqual({ showStats: false, noGames: false });
  });
});

describe('teamPageSections', () => {
  const empty = { columns: [], rows: [] };
  const base = { teamStats: [], batting: empty, pitching: empty, hasGames: true, statsShown: true };
  const stat = [{ key: 'a', label: 'A', display: '1' }];

  it('should show no stat section for a team with a record but no stat data', () => {
    expect(teamPageSections(base as never)).toEqual({ statPanel: false, batting: false, pitching: false });
  });

  it('should show each section only when its data exists', () => {
    expect(teamPageSections({ ...base, teamStats: stat } as never)).toEqual({ statPanel: true, batting: false, pitching: false });
    expect(teamPageSections({ ...base, batting: table } as never)).toEqual({ statPanel: false, batting: true, pitching: false });
    expect(teamPageSections({ ...base, batting: table, pitching: table } as never)).toEqual({ statPanel: false, batting: true, pitching: true });
  });

  it('should show nothing when stats are hidden or the team has no games and no players', () => {
    expect(teamPageSections({ ...base, teamStats: stat, batting: table, statsShown: false } as never)).toEqual({ statPanel: false, batting: false, pitching: false });
    expect(teamPageSections({ ...base, hasGames: false, teamStats: stat } as never)).toEqual({ statPanel: false, batting: false, pitching: false });
  });
});
