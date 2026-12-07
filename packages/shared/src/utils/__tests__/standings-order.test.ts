import { compareStandingsRecord, compareStandingsTiebreak } from '../standings-order';

const team = (name: string, wins: number, losses: number, ties = 0) => ({
  name,
  wins,
  losses,
  pct: wins + losses + ties === 0 ? 0 : wins / (wins + losses + ties),
});

describe('compareStandingsRecord', () => {
  it('should rank more wins ahead of a better win percentage', () => {
    const rows = [team('3-0', 3, 0), team('5-4', 5, 4)];
    expect(rows.sort(compareStandingsRecord).map((r) => r.name)).toEqual(['5-4', '3-0']);
  });

  it('should break a wins tie by win percentage, then fewer losses', () => {
    const rows = [team('4-4', 4, 4), team('4-3-1', 4, 3, 1), team('4-2', 4, 2)];
    expect(rows.sort(compareStandingsRecord).map((r) => r.name)).toEqual(['4-2', '4-3-1', '4-4']);
  });
});

describe('compareStandingsTiebreak', () => {
  it('should put the better record first regardless of wins', () => {
    expect(compareStandingsTiebreak(team('2-1', 2, 1), team('2-4', 2, 4))).toBeLessThan(0);
    expect(compareStandingsTiebreak(team('2-4', 2, 4), team('2-1', 2, 1))).toBeGreaterThan(0);
  });
});
