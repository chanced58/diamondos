import type { ScheduleSettings } from '../../../validation/league-schedule';
import type { PlannedGame } from '../generate';
import type { ScheduleTeam } from '../matchups';
import { summarizeSchedule } from '../summary';
import type { BookedGame, ScheduleField } from '../types';

const FIELD_1 = '11111111-1111-4111-8111-111111111111';
const FIELDS: ScheduleField[] = [{ id: FIELD_1, timeZone: 'America/Chicago' }];

const TEAMS: ScheduleTeam[] = [
  { id: 'a', divisionId: 'east' },
  { id: 'b', divisionId: 'east' },
  { id: 'c', divisionId: 'west' },
  { id: 'd', divisionId: null },
];

const SETTINGS: ScheduleSettings = {
  season: 'Spring 2027',
  startDate: '2027-04-03',
  endDate: '2027-06-19',
  daysPlayed: [6],
  fields: [{ fieldId: FIELD_1, windows: [{ day: 6, opens: '09:00', closes: '23:00' }] }],
  gameLengthMinutes: 120,
  datesOff: [],
  matchups: { mode: 'division_weighted', sameDivision: 3, otherDivision: 1 },
  allowDoubleheaders: true,
  maxGamesPerWeek: null,
};

function game(homeTeamId: string, awayTeamId: string, startsAt: string): PlannedGame {
  return { homeTeamId, awayTeamId, fieldId: FIELD_1, startsAt, durationMinutes: 120 };
}

describe('summarizeSchedule', () => {
  it('should count games, home and away, the division split, doubleheaders and the required total', () => {
    const games = [
      game('a', 'b', '2027-04-03T14:00:00.000Z'), // Sat 3 Apr 09:00 CDT
      game('c', 'a', '2027-04-03T16:00:00.000Z'), // Sat 3 Apr 11:00 — a's doubleheader
      // Sat 3 Apr 19:00 CDT is Sunday in UTC; it is still a's third game on the local Saturday
      game('a', 'd', '2027-04-04T00:00:00.000Z'),
      game('b', 'c', '2027-04-10T14:00:00.000Z'),
    ];
    const booked: BookedGame[] = [
      {
        fieldId: FIELD_1,
        homeTeamId: 'b',
        awayTeamId: 'a',
        startsAt: '2027-04-17T14:00:00.000Z',
        endsAt: '2027-04-17T16:00:00.000Z',
        countsTowardMatchups: true,
      },
      {
        fieldId: FIELD_1,
        homeTeamId: 'other-1',
        awayTeamId: 'other-2',
        startsAt: '2027-04-17T16:00:00.000Z',
        endsAt: '2027-04-17T18:00:00.000Z',
        countsTowardMatchups: false,
      },
    ];

    const summary = summarizeSchedule(TEAMS, SETTINGS, games, booked, FIELDS);
    const byTeam = new Map(summary.map((row) => [row.teamId, row]));

    expect(summary.map((row) => row.teamId)).toEqual(['a', 'b', 'c', 'd']);
    expect(byTeam.get('a')).toEqual({
      teamId: 'a',
      games: 4,
      home: 2,
      away: 2,
      sameDivision: 2,
      otherDivision: 2,
      doubleheaders: 1,
      required: 5,
    });
    expect(byTeam.get('b')).toEqual({
      teamId: 'b',
      games: 3,
      home: 2,
      away: 1,
      sameDivision: 2,
      otherDivision: 1,
      doubleheaders: 0,
      required: 5,
    });
    expect(byTeam.get('d')).toMatchObject({
      games: 1,
      home: 0,
      away: 1,
      sameDivision: 0,
      otherDivision: 1,
      required: 3,
    });
  });

  it('should take required meetings from balanced mode', () => {
    const balanced = { ...SETTINGS, matchups: { mode: 'balanced' as const, gamesPerOpponent: 2 } };
    const summary = summarizeSchedule(TEAMS, balanced, [], [], FIELDS);
    expect(
      summary.every((row) => row.required === 6 && row.games === 0 && row.doubleheaders === 0),
    ).toBe(true);
  });

  it("should count a booked game on its own venue's local day", () => {
    const booked: BookedGame[] = [
      {
        fieldId: null,
        homeTeamId: 'a',
        awayTeamId: 'c',
        startsAt: '2027-04-03T06:00:00.000Z',
        endsAt: '2027-04-03T08:00:00.000Z',
        countsTowardMatchups: true,
        timeZone: 'America/Los_Angeles',
      },
    ];
    const summary = summarizeSchedule(
      TEAMS,
      SETTINGS,
      [game('a', 'b', '2027-04-03T14:00:00.000Z')],
      booked,
      FIELDS,
    );
    expect(summary.find((row) => row.teamId === 'a')?.doubleheaders).toBe(0);
    const withoutZone = summarizeSchedule(
      TEAMS,
      SETTINGS,
      [game('a', 'b', '2027-04-03T14:00:00.000Z')],
      [{ ...booked[0], timeZone: undefined }],
      FIELDS,
    );
    expect(withoutZone.find((row) => row.teamId === 'a')?.doubleheaders).toBe(1);
  });
});
