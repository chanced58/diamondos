import type { ScheduleSettings } from '../../../validation/league-schedule';
import { buildMatchupRounds, requiredMeetings, type Matchup, type ScheduleTeam } from '../matchups';
import type { BookedGame } from '../types';

const BALANCED_2: ScheduleSettings['matchups'] = { mode: 'balanced', gamesPerOpponent: 2 };

function makeTeams(count: number, divisionOf: (index: number) => string | null = () => null): ScheduleTeam[] {
  return Array.from({ length: count }, (_, index) => ({ id: `t${index + 1}`, divisionId: divisionOf(index) }));
}

const pairOf = (m: Matchup) => [m.teamA, m.teamB].sort().join('-');

function countByPair(rounds: Matchup[][]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const m of rounds.flat()) counts.set(pairOf(m), (counts.get(pairOf(m)) ?? 0) + 1);
  return counts;
}

function expectNoTeamTwiceInARound(rounds: Matchup[][]) {
  for (const round of rounds) {
    const ids = round.flatMap((m) => [m.teamA, m.teamB]);
    expect(new Set(ids).size).toBe(ids.length);
  }
}

describe('buildMatchupRounds', () => {
  it('should play every pair twice in balanced mode with four teams', () => {
    const rounds = buildMatchupRounds(makeTeams(4), BALANCED_2, [], 1);
    expect(rounds.flat()).toHaveLength(12);
    const counts = countByPair(rounds);
    expect(counts.size).toBe(6);
    for (const count of counts.values()) expect(count).toBe(2);
    expectNoTeamTwiceInARound(rounds);
  });

  it('should give an odd team count a bye each round with no self-pairing', () => {
    const rounds = buildMatchupRounds(makeTeams(5), { mode: 'balanced', gamesPerOpponent: 1 }, [], 7);
    expect(rounds.flat()).toHaveLength(10);
    for (const round of rounds) expect(round).toHaveLength(2);
    for (const m of rounds.flat()) expect(m.teamA).not.toBe(m.teamB);
    expectNoTeamTwiceInARound(rounds);
  });

  it('should weight same-division and cross-division pairs', () => {
    const teams = makeTeams(6, (index) => (index < 3 ? 'east' : 'west'));
    const rounds = buildMatchupRounds(teams, { mode: 'division_weighted', sameDivision: 2, otherDivision: 1 }, [], 3);
    const matchups = rounds.flat();
    expect(matchups.filter((m) => m.sameDivision)).toHaveLength(12);
    expect(matchups.filter((m) => !m.sameDivision)).toHaveLength(9);
    for (const count of countByPair(rounds).values()) expect([1, 2]).toContain(count);
    expectNoTeamTwiceInARound(rounds);
  });

  it('should schedule no cross-division matchups when otherDivision is 0', () => {
    const teams = makeTeams(6, (index) => (index < 3 ? 'east' : 'west'));
    const rounds = buildMatchupRounds(teams, { mode: 'division_weighted', sameDivision: 2, otherDivision: 0 }, [], 3);
    expect(rounds.flat().every((m) => m.sameDivision)).toBe(true);
    expect(rounds.flat()).toHaveLength(12);
  });

  it('should treat a team without a division as different from everyone', () => {
    const teams: ScheduleTeam[] = [
      { id: 'a', divisionId: null },
      { id: 'b', divisionId: null },
      { id: 'c', divisionId: 'east' },
    ];
    const rounds = buildMatchupRounds(teams, { mode: 'division_weighted', sameDivision: 2, otherDivision: 1 }, [], 1);
    expect(rounds.flat().every((m) => !m.sameDivision)).toBe(true);
  });

  it('should remove a meeting already booked, whichever side was home', () => {
    const booked: BookedGame = {
      fieldId: null,
      homeTeamId: 't2',
      awayTeamId: 't1',
      startsAt: '2027-04-01T18:00:00Z',
      endsAt: '2027-04-01T20:00:00Z',
      countsTowardMatchups: true,
    };
    const rounds = buildMatchupRounds(makeTeams(4), BALANCED_2, [booked], 1);
    const remaining = rounds.flat().filter((m) => pairOf(m) === 't1-t2');
    expect(remaining).toHaveLength(1);
    expect(remaining[0].meeting).toBe(2);
  });

  it('should ignore booked games that do not count or involve outside teams', () => {
    const base = {
      fieldId: null,
      startsAt: '2027-04-01T18:00:00Z',
      endsAt: '2027-04-01T20:00:00Z',
    };
    const booked: BookedGame[] = [
      { ...base, homeTeamId: 't1', awayTeamId: 't2', countsTowardMatchups: false },
      { ...base, homeTeamId: 't1', awayTeamId: 'outsider', countsTowardMatchups: true },
    ];
    expect(buildMatchupRounds(makeTeams(4), BALANCED_2, booked, 1).flat()).toHaveLength(12);
  });

  it('should return identical output for the same seed', () => {
    const teams = makeTeams(6);
    expect(buildMatchupRounds(teams, BALANCED_2, [], 42)).toEqual(buildMatchupRounds(teams, BALANCED_2, [], 42));
  });

  it('should return no rounds for fewer than two teams', () => {
    expect(buildMatchupRounds([], BALANCED_2, [], 1)).toEqual([]);
    expect(buildMatchupRounds(makeTeams(1), BALANCED_2, [], 1)).toEqual([]);
  });
});

describe('requiredMeetings', () => {
  it('should ignore divisions in balanced mode', () => {
    const a = { id: 'a', divisionId: 'x' };
    const b = { id: 'b', divisionId: 'y' };
    expect(requiredMeetings(a, b, BALANCED_2)).toBe(2);
  });
});
