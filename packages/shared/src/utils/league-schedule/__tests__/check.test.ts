import type { ScheduleSettings } from '../../../validation/league-schedule';
import { checkPlannedGame } from '../check';
import type { PlannedGame } from '../generate';
import type { BookedGame, ScheduleField } from '../types';

const FIELD_1 = '11111111-1111-4111-8111-111111111111';
const FIELD_2 = '22222222-2222-4222-8222-222222222222';
const FIELDS: ScheduleField[] = [
  { id: FIELD_1, timeZone: 'America/Chicago' },
  { id: FIELD_2, timeZone: 'America/Chicago' },
];

function settingsFor(overrides: Partial<ScheduleSettings> = {}): ScheduleSettings {
  return {
    season: 'Spring 2027',
    startDate: '2027-04-03',
    endDate: '2027-06-19',
    daysPlayed: [6],
    fields: [
      { fieldId: FIELD_1, windows: [{ day: 6, opens: '09:00', closes: '17:00' }] },
      { fieldId: FIELD_2, windows: [{ day: 6, opens: '09:00', closes: '17:00' }] },
    ],
    gameLengthMinutes: 120,
    datesOff: [],
    matchups: { mode: 'balanced', gamesPerOpponent: 2 },
    allowDoubleheaders: false,
    maxGamesPerWeek: null,
    ...overrides,
  };
}

// Saturday 3 April 2027, 09:00 CDT
const SAT_9AM = '2027-04-03T14:00:00.000Z';
const SAT_11AM = '2027-04-03T16:00:00.000Z';

function game(overrides: Partial<PlannedGame> = {}): PlannedGame {
  return {
    homeTeamId: 'a',
    awayTeamId: 'b',
    fieldId: FIELD_1,
    startsAt: SAT_9AM,
    durationMinutes: 120,
    ...overrides,
  };
}

describe('checkPlannedGame', () => {
  it('should pass a game inside the settings with nothing else around', () => {
    expect(checkPlannedGame(game(), [], [], settingsFor(), FIELDS)).toEqual({
      blocking: null,
      flags: [],
    });
  });

  it('should block a game overlapping another on the same field', () => {
    const other = game({ homeTeamId: 'c', awayTeamId: 'd', startsAt: '2027-04-03T15:00:00.000Z' });
    expect(checkPlannedGame(game(), [other], [], settingsFor(), FIELDS).blocking).toBe(
      'field_overlap',
    );
  });

  it('should block a game overlapping a booked game on the same field', () => {
    const booked: BookedGame = {
      fieldId: FIELD_1,
      homeTeamId: 'x',
      awayTeamId: 'y',
      startsAt: SAT_9AM,
      endsAt: SAT_11AM,
      countsTowardMatchups: false,
    };
    expect(checkPlannedGame(game(), [], [booked], settingsFor(), FIELDS).blocking).toBe(
      'field_overlap',
    );
  });

  it('should block a team playing overlapping games on different fields', () => {
    const other = game({ homeTeamId: 'c', awayTeamId: 'a', fieldId: FIELD_2 });
    expect(checkPlannedGame(game(), [other], [], settingsFor(), FIELDS).blocking).toBe(
      'team_overlap',
    );
  });

  it('should report a field overlap before a team overlap', () => {
    const other = game({ homeTeamId: 'a', awayTeamId: 'c' });
    expect(checkPlannedGame(game(), [other], [], settingsFor(), FIELDS).blocking).toBe(
      'field_overlap',
    );
  });

  it('should allow a back-to-back game on the same field', () => {
    const other = game({ homeTeamId: 'c', awayTeamId: 'd', startsAt: SAT_11AM });
    expect(checkPlannedGame(game(), [other], [], settingsFor(), FIELDS).blocking).toBeNull();
  });

  it('should flag a Wednesday game when only Saturday is played without blocking it', () => {
    const wednesday = game({ startsAt: '2027-04-07T23:00:00.000Z' });
    const result = checkPlannedGame(wednesday, [], [], settingsFor(), FIELDS);
    expect(result.blocking).toBeNull();
    expect(result.flags).toContain('day_not_played');
    expect(result.flags).toContain('outside_window');
  });

  it('should flag a game that runs past the window', () => {
    const late = game({ startsAt: '2027-04-03T21:30:00.000Z' }); // 16:30 local
    expect(checkPlannedGame(late, [], [], settingsFor(), FIELDS).flags).toEqual(['outside_window']);
  });

  it('should flag a game on a field the settings do not use', () => {
    const settings = settingsFor({
      fields: [{ fieldId: FIELD_2, windows: [{ day: 6, opens: '09:00', closes: '17:00' }] }],
    });
    expect(checkPlannedGame(game(), [], [], settings, FIELDS).flags).toEqual(['outside_window']);
  });

  it('should flag a date off', () => {
    const settings = settingsFor({ datesOff: ['2027-04-03'] });
    expect(checkPlannedGame(game(), [], [], settings, FIELDS).flags).toEqual(['date_off']);
  });

  it('should flag a second game in a day without doubleheaders', () => {
    const other = game({ homeTeamId: 'a', awayTeamId: 'c', startsAt: SAT_11AM });
    expect(checkPlannedGame(game(), [other], [], settingsFor(), FIELDS).flags).toEqual([
      'over_daily_limit',
    ]);
  });

  it('should allow a doubleheader against a different opponent but not the same one', () => {
    const settings = settingsFor({ allowDoubleheaders: true });
    const differentOpponent = game({ homeTeamId: 'a', awayTeamId: 'c', startsAt: SAT_11AM });
    expect(checkPlannedGame(game(), [differentOpponent], [], settings, FIELDS).flags).toEqual([]);

    const sameOpponent = game({ homeTeamId: 'b', awayTeamId: 'a', startsAt: SAT_11AM });
    expect(checkPlannedGame(game(), [sameOpponent], [], settings, FIELDS).flags).toEqual([
      'over_daily_limit',
    ]);
  });

  it('should flag a third game in a day with doubleheaders', () => {
    const settings = settingsFor({ allowDoubleheaders: true });
    const others = [
      game({ homeTeamId: 'a', awayTeamId: 'c', startsAt: SAT_11AM }),
      game({ homeTeamId: 'd', awayTeamId: 'a', startsAt: '2027-04-03T18:00:00.000Z' }),
    ];
    expect(checkPlannedGame(game(), others, [], settings, FIELDS).flags).toEqual([
      'over_daily_limit',
    ]);
  });

  it('should count booked games toward the weekly limit', () => {
    const settings = settingsFor({ daysPlayed: [3, 6], maxGamesPerWeek: 1 });
    const booked: BookedGame = {
      fieldId: FIELD_2,
      homeTeamId: 'b',
      awayTeamId: 'z',
      startsAt: '2027-03-31T23:00:00.000Z', // Wednesday 31 March, same Monday-Sunday week
      endsAt: '2027-04-01T01:00:00.000Z',
      countsTowardMatchups: true,
    };
    expect(checkPlannedGame(game(), [], [booked], settings, FIELDS).flags).toEqual([
      'over_weekly_limit',
    ]);
  });

  it('should read a field with an unknown time zone in UTC', () => {
    const fields: ScheduleField[] = [{ id: FIELD_1, timeZone: 'Not/AZone' }];
    const utcMorning = game({ startsAt: '2027-04-03T09:00:00.000Z' });
    expect(checkPlannedGame(utcMorning, [], [], settingsFor(), fields)).toEqual({
      blocking: null,
      flags: [],
    });
  });

  it("should read a booked game's day in its own venue's zone", () => {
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
    expect(checkPlannedGame(game(), [], booked, settingsFor(), FIELDS).flags).toEqual([]);
    expect(
      checkPlannedGame(game(), [], [{ ...booked[0], timeZone: undefined }], settingsFor(), FIELDS)
        .flags,
    ).toEqual(['over_daily_limit']);
  });
});
