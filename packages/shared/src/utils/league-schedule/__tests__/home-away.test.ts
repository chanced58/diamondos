import { assignHomeTeams } from '../home-away';
import type { BookedGame } from '../types';

const FIELD = 'field-1';

function bookedMeeting(homeTeamId: string, awayTeamId: string, startsAt: string): BookedGame {
  return {
    fieldId: FIELD,
    homeTeamId,
    awayTeamId,
    startsAt,
    endsAt: startsAt.replace('T15', 'T17'),
    countsTowardMatchups: true,
  };
}

describe('assignHomeTeams', () => {
  it('should alternate generated meetings around a booked meeting in play order', () => {
    const booked = [bookedMeeting('A', 'B', '2027-04-10T15:00:00.000Z')];
    const games = [
      { teamA: 'A', teamB: 'B', startsAt: '2027-04-03T15:00:00.000Z', fieldId: FIELD },
      { teamA: 'A', teamB: 'B', startsAt: '2027-04-17T15:00:00.000Z', fieldId: FIELD },
    ];
    const sides = assignHomeTeams(games, booked, ['A', 'B'], 1);
    expect(sides.map((side) => side.homeTeamId)).toEqual(['B', 'B']);
  });

  it('should alternate backwards from the first booked meeting', () => {
    const booked = [bookedMeeting('A', 'B', '2027-04-24T15:00:00.000Z')];
    const games = [
      { teamA: 'A', teamB: 'B', startsAt: '2027-04-17T15:00:00.000Z', fieldId: FIELD },
      { teamA: 'A', teamB: 'B', startsAt: '2027-04-03T15:00:00.000Z', fieldId: FIELD },
    ];
    const sides = assignHomeTeams(games, booked, ['A', 'B'], 1);
    expect(sides.map((side) => side.homeTeamId)).toEqual(['B', 'A']);
  });

  it('should flip the latest earlier meeting when every booked meeting came first', () => {
    const booked = [
      bookedMeeting('A', 'B', '2027-04-03T15:00:00.000Z'),
      bookedMeeting('B', 'A', '2027-04-10T15:00:00.000Z'),
    ];
    const games = [
      { teamA: 'A', teamB: 'B', startsAt: '2027-04-17T15:00:00.000Z', fieldId: FIELD },
    ];
    const sides = assignHomeTeams(games, booked, ['A', 'B'], 1);
    expect(sides[0].homeTeamId).toBe('A');
  });

  it('should let even home and away win over alternation where booked meetings would tip a team', () => {
    // Every pair has one booked meeting, so no pair can be flipped whole.
    const booked = [
      bookedMeeting('t03', 't02', '2027-04-04T15:00:00.000Z'),
      bookedMeeting('t01', 't03', '2027-05-11T15:00:00.000Z'),
      bookedMeeting('t02', 't01', '2027-05-12T15:00:00.000Z'),
    ];
    const games = [
      ['t01', 't02', '2027-03-20'],
      ['t01', 't03', '2027-04-03'],
      ['t02', 't03', '2027-04-17'],
      ['t01', 't02', '2027-05-01'],
      ['t01', 't03', '2027-05-15'],
      ['t02', 't03', '2027-05-29'],
    ].map(([teamA, teamB, date]) => ({
      teamA,
      teamB,
      startsAt: `${date}T14:00:00.000Z`,
      fieldId: FIELD,
    }));
    const teams = ['t01', 't02', 't03'];
    const sides = assignHomeTeams(games, booked, teams, 74);

    const balance = new Map(teams.map((team) => [team, 0]));
    for (const { homeTeamId, awayTeamId } of [...sides, ...booked]) {
      balance.set(homeTeamId, (balance.get(homeTeamId) ?? 0) + 1);
      balance.set(awayTeamId, (balance.get(awayTeamId) ?? 0) - 1);
    }
    expect([...balance.values()].every((value) => Math.abs(value) <= 1)).toBe(true);
  });
});
