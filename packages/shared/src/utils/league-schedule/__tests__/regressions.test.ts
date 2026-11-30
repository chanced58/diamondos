import type { ScheduleSettings } from '../../../validation/league-schedule';
import { utcToZonedDateTime } from '../../date';
import { generateLeagueSchedule, type GenerateInput, type GenerateResult } from '../generate';
import { buildScheduleSlots } from '../slots';
import type { BookedGame, ScheduleField } from '../types';

/**
 * Inputs on which an earlier version of the field-sharing change did worse than
 * the generator before it (9180c0b8); the bounds are that version's numbers.
 */

const FIELD_1 = '11111111-1111-4111-8111-111111111111';
const FIELD_2 = '22222222-2222-4222-8222-222222222222';
const FIELD_3 = '33333333-3333-4333-8333-333333333333';
const FIELD_4 = '44444444-4444-4444-8444-444444444444';

const teamsOf = (count: number, divisionOf: (index: number) => string | null = () => null) =>
  Array.from({ length: count }, (_, index) => ({
    id: `t${index + 1}`,
    divisionId: divisionOf(index),
  }));

function fieldsIn(timeZones: string[]): ScheduleField[] {
  return timeZones.map((timeZone, index) => ({
    id: [FIELD_1, FIELD_2, FIELD_3, FIELD_4][index],
    timeZone,
  }));
}

function settingsFor(
  overrides: Partial<ScheduleSettings> & { windows: { opens: string; closes: string }[] },
): ScheduleSettings {
  const { windows, ...rest } = overrides;
  const daysPlayed = rest.daysPlayed ?? [6];
  return {
    season: 'Spring 2031',
    startDate: '2031-04-05',
    endDate: '2031-06-28',
    daysPlayed,
    fields: windows.map((window, index) => ({
      fieldId: [FIELD_1, FIELD_2, FIELD_3, FIELD_4][index],
      windows: daysPlayed.map((day) => ({ day, ...window })),
    })),
    gameLengthMinutes: 120,
    datesOff: [],
    matchups: { mode: 'balanced', gamesPerOpponent: 1 },
    allowDoubleheaders: true,
    maxGamesPerWeek: null,
    ...rest,
  };
}

const otherLeagueGame = (fieldId: string, startsAt: string, endsAt: string): BookedGame => ({
  fieldId,
  homeTeamId: 'o1',
  awayTeamId: 'o2',
  startsAt,
  endsAt,
  countsTowardMatchups: false,
});

function zoneOf(input: GenerateInput, fieldId: string | null): string {
  return (input.fields.find((field) => field.id === fieldId) ?? input.fields[0]).timeZone;
}

/** Free slots that start before the day's last game: the day was not compact. */
function gapsIn(input: GenerateInput, result: GenerateResult): number {
  const used = new Set(result.games.map((game) => `${game.fieldId} ${game.startsAt}`));
  const lastStartByDay = new Map<string, string>();
  for (const game of result.games) {
    const day = utcToZonedDateTime(game.startsAt, zoneOf(input, game.fieldId)).date;
    if ((lastStartByDay.get(day) ?? '') < game.startsAt) lastStartByDay.set(day, game.startsAt);
  }
  return buildScheduleSlots(input.settings, input.fields, input.booked).filter((slot) => {
    const lastStart = lastStartByDay.get(slot.localDate);
    return (
      !used.has(`${slot.fieldId} ${slot.startsAt}`) && !!lastStart && lastStart > slot.startsAt
    );
  }).length;
}

/** Days on which a team played twice, summed over teams. */
function doubleheaderTeamDays(input: GenerateInput, result: GenerateResult): number {
  const perTeamDay = new Map<string, number>();
  for (const game of result.games) {
    const day = utcToZonedDateTime(game.startsAt, zoneOf(input, game.fieldId)).date;
    for (const team of [game.homeTeamId, game.awayTeamId]) {
      perTeamDay.set(`${team} ${day}`, (perTeamDay.get(`${team} ${day}`) ?? 0) + 1);
    }
  }
  return [...perTeamDay.values()].filter((count) => count >= 2).length;
}

const chicago = (count: number) => fieldsIn(Array.from({ length: count }, () => 'America/Chicago'));
const openAllDay = (count: number) =>
  Array.from({ length: count }, () => ({ opens: '09:00', closes: '21:00' }));

describe('generateLeagueSchedule regressions', () => {
  it('should keep days compact for thirty teams over twelve weekends', () => {
    const input: GenerateInput = {
      teams: teamsOf(30),
      fields: chicago(4),
      settings: settingsFor({ daysPlayed: [0, 6], endDate: '2031-06-22', windows: openAllDay(4) }),
      booked: [],
      seed: 1,
    };
    const result = generateLeagueSchedule(input);

    expect(result.unplaced).toEqual([]);
    expect(gapsIn(input, result)).toBeLessThanOrEqual(4); // 9180c0b8: 4
  });

  it('should not add doubleheaders for sixteen teams on three fields', () => {
    const input: GenerateInput = {
      teams: teamsOf(16),
      fields: chicago(3),
      settings: settingsFor({
        daysPlayed: [0, 6],
        endDate: '2031-07-12',
        gameLengthMinutes: 150,
        matchups: { mode: 'balanced', gamesPerOpponent: 2 },
        windows: openAllDay(3),
      }),
      booked: [
        otherLeagueGame(FIELD_3, '2031-07-12T21:00:00.000Z', '2031-07-12T23:00:00.000Z'),
        otherLeagueGame(FIELD_2, '2031-05-03T17:00:00.000Z', '2031-05-03T19:00:00.000Z'),
        otherLeagueGame(FIELD_1, '2031-07-05T20:00:00.000Z', '2031-07-05T22:00:00.000Z'),
        otherLeagueGame(FIELD_1, '2031-06-14T17:00:00.000Z', '2031-06-14T19:00:00.000Z'),
      ],
      seed: 172,
    };
    const result = generateLeagueSchedule(input);

    expect(result.unplaced).toEqual([]);
    expect(doubleheaderTeamDays(input, result)).toBeLessThanOrEqual(90); // 9180c0b8: 90
  });

  it('should not add doubleheaders for eleven teams on two Pacific fields', () => {
    const input: GenerateInput = {
      teams: teamsOf(11),
      fields: fieldsIn(['America/Los_Angeles', 'America/Los_Angeles']),
      settings: settingsFor({
        endDate: '2031-06-14',
        gameLengthMinutes: 150,
        datesOff: ['2031-05-24'],
        windows: openAllDay(2),
      }),
      booked: [
        otherLeagueGame(FIELD_2, '2031-06-07T15:00:00.000Z', '2031-06-07T17:00:00.000Z'),
        otherLeagueGame(FIELD_1, '2031-05-10T18:00:00.000Z', '2031-05-10T20:00:00.000Z'),
        otherLeagueGame(FIELD_1, '2031-05-10T18:00:00.000Z', '2031-05-10T20:00:00.000Z'),
        otherLeagueGame(FIELD_2, '2031-05-03T15:00:00.000Z', '2031-05-03T17:00:00.000Z'),
      ],
      seed: 31,
    };
    const result = generateLeagueSchedule(input);

    expect(result.unplaced).toEqual([]);
    expect(doubleheaderTeamDays(input, result)).toBeLessThanOrEqual(7); // 9180c0b8: 7
  });

  it('should place every matchup of a league its fields in three zones can hold', () => {
    const input: GenerateInput = {
      teams: teamsOf(8, (index) => ['w', 'e', 'w', 'e', null, 'e', 'e', 'e'][index]),
      fields: fieldsIn(['America/Chicago', 'America/New_York', 'America/Chicago']),
      settings: settingsFor({
        endDate: '2031-04-28',
        gameLengthMinutes: 150,
        datesOff: ['2031-04-18'],
        windows: [
          { opens: '11:00', closes: '19:00' },
          { opens: '09:00', closes: '18:00' },
          { opens: '08:00', closes: '12:00' },
        ],
      }),
      booked: [
        otherLeagueGame(FIELD_3, '2031-04-05T16:00:00.000Z', '2031-04-05T18:00:00.000Z'),
        otherLeagueGame(FIELD_1, '2031-04-14T19:00:00.000Z', '2031-04-14T21:00:00.000Z'),
      ],
      seed: 148,
    };

    expect(generateLeagueSchedule(input).unplaced).toEqual([]); // 9180c0b8: 0
  });

  it('should leave no more matchups over than before in an over-full season', () => {
    const divisions = [
      'w',
      null,
      'w',
      'e',
      'w',
      null,
      'w',
      null,
      'w',
      null,
      'e',
      'e',
      'w',
      null,
      null,
      'w',
    ];
    const input: GenerateInput = {
      teams: teamsOf(16, (index) => divisions[index]),
      fields: fieldsIn([
        'America/Chicago',
        'America/Los_Angeles',
        'America/New_York',
        'America/Phoenix',
      ]),
      settings: settingsFor({
        daysPlayed: [3],
        endDate: '2031-05-15',
        datesOff: ['2031-05-09'],
        maxGamesPerWeek: 2,
        windows: [
          { opens: '11:00', closes: '19:00' },
          { opens: '09:00', closes: '18:00' },
          { opens: '09:00', closes: '17:00' },
          { opens: '09:00', closes: '16:00' },
        ],
      }),
      booked: [otherLeagueGame(FIELD_1, '2031-04-26T17:00:00.000Z', '2031-04-26T19:00:00.000Z')],
      seed: 5,
    };

    expect(generateLeagueSchedule(input).unplaced.length).toBeLessThanOrEqual(30); // 9180c0b8: 30
  });
});
