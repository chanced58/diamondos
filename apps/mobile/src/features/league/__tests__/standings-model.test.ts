import type { StandingsTeamRow } from '@baseball/shared';
import { DEFAULT_STANDINGS_SORT, formatDiff, formatLast5, formatPct, formatStreak, nextStandingsSort, sortStandings } from '../standings-model';

const row = (name: string, overrides: Partial<StandingsTeamRow>): StandingsTeamRow => ({
  key: name, name, organization: null, teamId: null, isActive: false, isOpponent: false,
  wins: 0, losses: 0, ties: 0, pct: 0, rf: 0, ra: 0, diff: 0, gamesPlayed: 0, last5: [], streak: null,
  ...overrides,
});

describe('standings model', () => {
  it('should format the standings cells as the web does', () => {
    expect(formatPct({ pct: 2 / 3, gamesPlayed: 3 })).toBe('.667');
    expect(formatPct({ pct: 1, gamesPlayed: 2 })).toBe('1.000');
    expect(formatPct({ pct: 0, gamesPlayed: 0 })).toBe('—');
    expect([formatDiff(4), formatDiff(-2), formatDiff(0)]).toEqual(['+4', '-2', '0']);
    expect(formatStreak({ type: 'W', count: 3 })).toBe('W3');
    expect(formatStreak(null)).toBe('—');
    expect(formatLast5(['W', 'W', 'L'])).toBe('WWL');
  });

  it('should rank by wins by default, ties to the better percentage, then fewer losses', () => {
    const rows = [
      row('Winless', { losses: 3, gamesPlayed: 3 }),
      row('Unplayed', {}),
      row('Two, more losses', { wins: 2, losses: 2, pct: 0.5, gamesPlayed: 4 }),
      row('Two', { wins: 2, losses: 1, pct: 2 / 3, gamesPlayed: 3 }),
      row('Most wins', { wins: 3, losses: 3, pct: 0.5, gamesPlayed: 6 }),
    ];
    expect(sortStandings(rows, DEFAULT_STANDINGS_SORT).map((r) => r.name)).toEqual(['Most wins', 'Two', 'Two, more losses', 'Unplayed', 'Winless']);
  });

  it('should let more wins outrank a better percentage by default, and the reverse when sorting by PCT', () => {
    const rows = [
      row('Fewer wins, higher pct', { wins: 75, losses: 124, pct: 75 / 199, gamesPlayed: 199 }),
      row('More wins, lower pct', { wins: 101, losses: 167, pct: 101 / 268, gamesPlayed: 268 }),
    ];
    expect(sortStandings(rows, DEFAULT_STANDINGS_SORT).map((r) => r.name)).toEqual(['More wins, lower pct', 'Fewer wins, higher pct']);
    expect(sortStandings(rows, { key: 'pct', ascending: false }).map((r) => r.name)).toEqual(['Fewer wins, higher pct', 'More wins, lower pct']);
  });

  it('should keep the better record first among equal wins when wins sort low to high', () => {
    const rows = [
      row('2-4', { wins: 2, losses: 4, pct: 2 / 6, gamesPlayed: 6 }),
      row('2-1', { wins: 2, losses: 1, pct: 2 / 3, gamesPlayed: 3 }),
      row('1-0', { wins: 1, pct: 1, gamesPlayed: 1 }),
    ];
    expect(sortStandings(rows, { key: 'wins', ascending: true }).map((r) => r.name)).toEqual(['1-0', '2-1', '2-4']);
  });

  it('should keep teams yet to play last when sorting by PCT', () => {
    const rows = [
      row('Unplayed', {}),
      row('Half', { wins: 1, losses: 1, pct: 0.5, gamesPlayed: 2 }),
      row('Half, more wins', { wins: 2, losses: 2, pct: 0.5, gamesPlayed: 4 }),
      row('Best', { wins: 3, pct: 1, gamesPlayed: 3 }),
    ];
    expect(sortStandings(rows, { key: 'pct', ascending: false }).map((r) => r.name)).toEqual(['Best', 'Half, more wins', 'Half', 'Unplayed']);
  });

  it('should start losses and runs allowed low to high, and flip on a second tap', () => {
    expect(nextStandingsSort(DEFAULT_STANDINGS_SORT, 'ra')).toEqual({ key: 'ra', ascending: true });
    expect(nextStandingsSort(DEFAULT_STANDINGS_SORT, 'pct')).toEqual({ key: 'pct', ascending: false });
    expect(nextStandingsSort(DEFAULT_STANDINGS_SORT, 'wins')).toEqual({ key: 'wins', ascending: true });
    expect(nextStandingsSort({ key: 'wins', ascending: false }, 'wins')).toEqual({ key: 'wins', ascending: true });

    const rows = [row('Cold', { streak: { type: 'L', count: 3 } }), row('Hot', { streak: { type: 'W', count: 2 } })];
    expect(sortStandings(rows, { key: 'streak', ascending: false }).map((r) => r.name)).toEqual(['Hot', 'Cold']);
  });
});
