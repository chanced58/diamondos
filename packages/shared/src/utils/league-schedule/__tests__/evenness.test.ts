import type { ScheduleSettings } from '../../../validation/league-schedule';
import { utcToZonedDateTime } from '../../date';
import { generateLeagueSchedule, type PlannedGame } from '../generate';
import type { ScheduleField, ScheduleTeam } from '../index';

const FIELD_1 = '11111111-1111-4111-8111-111111111111';
const FIELD_2 = '22222222-2222-4222-8222-222222222222';
const FIELD_3 = '33333333-3333-4333-8333-333333333333';
const ZONE = 'America/Chicago';
const FIELDS: ScheduleField[] = [FIELD_1, FIELD_2, FIELD_3].map((id) => ({ id, timeZone: ZONE }));
const SEEDS = [1, 2, 3, 4, 5];

function makeTeams(count: number): ScheduleTeam[] {
  return Array.from({ length: count }, (_, index) => ({ id: `t${index + 1}`, divisionId: null }));
}

/** Saturdays only, 120-minute games, no doubleheaders; each field opens at 09:00. */
function settingsFor(
  windows: { fieldId: string; closes: string }[],
  endDate: string,
  gamesPerOpponent: number,
): ScheduleSettings {
  return {
    season: 'Spring 2031',
    startDate: '2031-04-05',
    endDate,
    daysPlayed: [6],
    fields: windows.map(({ fieldId, closes }) => ({
      fieldId,
      windows: [{ day: 6, opens: '09:00', closes }],
    })),
    gameLengthMinutes: 120,
    datesOff: [],
    matchups: { mode: 'balanced', gamesPerOpponent },
    allowDoubleheaders: false,
    maxGamesPerWeek: null,
  };
}

function countBy<T>(items: T[], key: (item: T) => string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const item of items) counts.set(key(item), (counts.get(key(item)) ?? 0) + 1);
  return counts;
}

const startTime = (game: PlannedGame) => utcToZonedDateTime(game.startsAt, ZONE).time;
const localDate = (game: PlannedGame) => utcToZonedDateTime(game.startsAt, ZONE).date;
const plays = (team: string) => (game: PlannedGame) =>
  game.homeTeamId === team || game.awayTeamId === team;

/** Each day uses the earliest start times, every field full before a later time is used. */
function expectCompactDays(games: PlannedGame[], fieldCount: number, startTimes: string[]) {
  const byDay = new Map<string, PlannedGame[]>();
  for (const game of games)
    byDay.set(localDate(game), [...(byDay.get(localDate(game)) ?? []), game]);
  for (const [date, dayGames] of byDay) {
    const perTime = countBy(dayGames, startTime);
    const expected = new Map<string, number>();
    let left = dayGames.length;
    for (const time of startTimes) {
      if (left === 0) break;
      expected.set(time, Math.min(fieldCount, left));
      left -= Math.min(fieldCount, left);
    }
    expect({ date, perTime: Object.fromEntries(perTime) }).toEqual({
      date,
      perTime: Object.fromEntries(expected),
    });
  }
}

describe('generateLeagueSchedule evenness', () => {
  // 6 teams, balanced 2, two fields open 09:00–17:00, twelve Saturdays: 3 games a week.
  const sixTeamSettings = settingsFor(
    [
      { fieldId: FIELD_1, closes: '17:00' },
      { fieldId: FIELD_2, closes: '17:00' },
    ],
    '2031-06-28',
    2,
  );

  it.each(SEEDS)('should share two equal fields and keep days compact (seed %i)', (seed) => {
    const teams = makeTeams(6);
    const result = generateLeagueSchedule({
      teams,
      fields: FIELDS,
      settings: sixTeamSettings,
      booked: [],
      seed,
    });

    expect(result.unplaced).toEqual([]);
    expect(result.games).toHaveLength(30);
    const perField = countBy(result.games, (game) => game.fieldId);
    expect(Math.abs((perField.get(FIELD_1) ?? 0) - 15)).toBeLessThanOrEqual(2);
    expect(Math.abs((perField.get(FIELD_2) ?? 0) - 15)).toBeLessThanOrEqual(2);
    expectCompactDays(result.games, 2, ['09:00', '11:00', '13:00', '15:00']);
  });

  it.each(SEEDS)('should spread each team across fields and start times (seed %i)', (seed) => {
    const teams = makeTeams(6);
    const result = generateLeagueSchedule({
      teams,
      fields: FIELDS,
      settings: sixTeamSettings,
      booked: [],
      seed,
    });

    for (const team of teams) {
      const teamGames = result.games.filter(plays(team.id));
      expect(teamGames).toHaveLength(10);
      const perField = countBy(teamGames, (game) => game.fieldId);
      expect(Math.max(...perField.values())).toBeLessThanOrEqual(7);
      const late = teamGames.filter((game) => startTime(game) === '11:00').length;
      expect(late).toBeGreaterThanOrEqual(1);
      expect(late).toBeLessThanOrEqual(5);
    }
  });

  it.each(SEEDS)(
    'should fill fields with unequal hours without leaving matchups (seed %i)',
    (seed) => {
      const settings = settingsFor(
        [
          { fieldId: FIELD_1, closes: '13:00' },
          { fieldId: FIELD_2, closes: '17:00' },
        ],
        '2031-06-28',
        2,
      );
      const result = generateLeagueSchedule({
        teams: makeTeams(6),
        fields: FIELDS,
        settings,
        booked: [],
        seed,
      });

      expect(result.unplaced).toEqual([]);
      expect(result.games).toHaveLength(30);
      const perField = countBy(result.games, (game) => game.fieldId);
      expect(Math.abs((perField.get(FIELD_1) ?? 0) - 15)).toBeLessThanOrEqual(2);
    },
  );

  it.each(SEEDS)('should share three fields and each team across them (seed %i)', (seed) => {
    // 8 teams, balanced 2: 4 games a week on three fields, sixteen Saturdays.
    const settings = settingsFor(
      [FIELD_1, FIELD_2, FIELD_3].map((fieldId) => ({ fieldId, closes: '17:00' })),
      '2031-07-19',
      2,
    );
    const teams = makeTeams(8);
    const result = generateLeagueSchedule({ teams, fields: FIELDS, settings, booked: [], seed });

    expect(result.unplaced).toEqual([]);
    expect(result.games).toHaveLength(56);
    const perField = [...countBy(result.games, (game) => game.fieldId).values()];
    expect(perField).toHaveLength(3);
    expect(Math.max(...perField) - Math.min(...perField)).toBeLessThanOrEqual(6);
    expectCompactDays(result.games, 3, ['09:00', '11:00', '13:00', '15:00']);
    for (const team of teams) {
      const teamGames = result.games.filter(plays(team.id));
      expect(Math.max(...countBy(teamGames, (game) => game.fieldId).values())).toBeLessThanOrEqual(
        7,
      );
      const late = teamGames.filter((game) => startTime(game) === '11:00').length;
      expect(late).toBeGreaterThanOrEqual(1);
      expect(late).toBeLessThanOrEqual(6);
    }
  });
});
