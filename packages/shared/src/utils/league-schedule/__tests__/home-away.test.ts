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
});
