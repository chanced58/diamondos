import type { ScheduleSettings } from '../../../validation/league-schedule';
import { utcToZonedDateTime } from '../../date';
import { generateLeagueSchedule, type GenerateResult, type PlannedGame } from '../generate';
import { buildMatchupRounds, type ScheduleTeam } from '../matchups';
import type { BookedGame, ScheduleField } from '../types';

const FIELD_1 = '11111111-1111-4111-8111-111111111111';
const FIELD_2 = '22222222-2222-4222-8222-222222222222';
const FIELD_3 = '33333333-3333-4333-8333-333333333333';
const FIELD_4 = '44444444-4444-4444-8444-444444444444';
const ZONE = 'America/Chicago';
const FIELDS: ScheduleField[] = [FIELD_1, FIELD_2, FIELD_3, FIELD_4].map((id) => ({
  id,
  timeZone: ZONE,
}));
const MS_PER_MINUTE = 60 * 1000;
const MS_PER_DAY = 24 * 60 * MS_PER_MINUTE;

function makeTeams(count: number): ScheduleTeam[] {
  return Array.from({ length: count }, (_, index) => ({ id: `t${index + 1}`, divisionId: null }));
}

function settingsFor(
  overrides: Partial<ScheduleSettings> & { fieldIds?: string[]; opens?: string; closes?: string },
) {
  const { fieldIds = [FIELD_1, FIELD_2], opens = '09:00', closes = '17:00', ...rest } = overrides;
  const daysPlayed = rest.daysPlayed ?? [6];
  return {
    season: 'Spring 2027',
    startDate: '2027-04-03',
    endDate: '2027-06-19',
    daysPlayed,
    fields: fieldIds.map((fieldId) => ({
      fieldId,
      windows: daysPlayed.map((day) => ({ day, opens, closes })),
    })),
    gameLengthMinutes: 120,
    datesOff: [],
    matchups: { mode: 'balanced', gamesPerOpponent: 2 },
    allowDoubleheaders: true,
    maxGamesPerWeek: null,
    ...rest,
  } as ScheduleSettings;
}

type TeamAppearance = {
  opponent: string;
  startMs: number;
  endMs: number;
  localDate: string;
  weekKey: string;
};

function localOf(startsAt: string) {
  const { date, time } = utcToZonedDateTime(startsAt, ZONE);
  const noon = Date.parse(`${date}T12:00:00Z`);
  const weekKey = new Date(noon - ((new Date(noon).getUTCDay() + 6) % 7) * MS_PER_DAY)
    .toISOString()
    .slice(0, 10);
  return { date, time, weekday: new Date(noon).getUTCDay(), weekKey };
}

function endOf(game: PlannedGame): number {
  return Date.parse(game.startsAt) + game.durationMinutes * MS_PER_MINUTE;
}

function appearancesByTeam(
  games: PlannedGame[],
  booked: BookedGame[],
): Map<string, TeamAppearance[]> {
  const byTeam = new Map<string, TeamAppearance[]>();
  const add = (team: string, opponent: string, startsAt: string, endMs: number) => {
    const local = localOf(startsAt);
    const list = byTeam.get(team) ?? [];
    list.push({
      opponent,
      startMs: Date.parse(startsAt),
      endMs,
      localDate: local.date,
      weekKey: local.weekKey,
    });
    byTeam.set(team, list);
  };
  for (const game of games) {
    add(game.homeTeamId, game.awayTeamId, game.startsAt, endOf(game));
    add(game.awayTeamId, game.homeTeamId, game.startsAt, endOf(game));
  }
  for (const game of booked) {
    add(game.homeTeamId, game.awayTeamId, game.startsAt, Date.parse(game.endsAt));
    add(game.awayTeamId, game.homeTeamId, game.startsAt, Date.parse(game.endsAt));
  }
  return byTeam;
}

function minutesOf(time: string): number {
  const [hours, minutes] = time.split(':');
  return Number(hours) * 60 + Number(minutes);
}

/** Every hard rule of the generator, checked independently of its implementation. */
function expectHardRules(
  result: GenerateResult,
  settings: ScheduleSettings,
  booked: BookedGame[] = [],
) {
  const violations: string[] = [];
  const intervals = [
    ...result.games.map((game) => ({
      fieldId: game.fieldId,
      startMs: Date.parse(game.startsAt),
      endMs: endOf(game),
    })),
    ...booked.map((game) => ({
      fieldId: game.fieldId,
      startMs: Date.parse(game.startsAt),
      endMs: Date.parse(game.endsAt),
    })),
  ];
  for (let i = 0; i < intervals.length; i += 1) {
    for (let j = i + 1; j < intervals.length; j += 1) {
      const [a, b] = [intervals[i], intervals[j]];
      if (a.fieldId === b.fieldId && a.startMs < b.endMs && b.startMs < a.endMs) {
        violations.push(`field overlap on ${a.fieldId} at ${new Date(a.startMs).toISOString()}`);
      }
    }
  }

  const dailyLimit = settings.allowDoubleheaders ? 2 : 1;
  for (const [team, appearances] of appearancesByTeam(result.games, booked)) {
    for (let i = 0; i < appearances.length; i += 1) {
      for (let j = i + 1; j < appearances.length; j += 1) {
        const [a, b] = [appearances[i], appearances[j]];
        if (a.startMs < b.endMs && b.startMs < a.endMs)
          violations.push(`${team} plays overlapping games`);
        if (a.localDate === b.localDate && a.opponent === b.opponent) {
          violations.push(`${team} plays ${a.opponent} twice on ${a.localDate}`);
        }
      }
    }
    const perDay = new Map<string, number>();
    const perWeek = new Map<string, number>();
    for (const appearance of appearances) {
      perDay.set(appearance.localDate, (perDay.get(appearance.localDate) ?? 0) + 1);
      perWeek.set(appearance.weekKey, (perWeek.get(appearance.weekKey) ?? 0) + 1);
    }
    for (const [date, count] of perDay) {
      if (count > dailyLimit) violations.push(`${team} plays ${count} games on ${date}`);
    }
    for (const [week, count] of perWeek) {
      if (settings.maxGamesPerWeek !== null && count > settings.maxGamesPerWeek) {
        violations.push(`${team} plays ${count} games in the week of ${week}`);
      }
    }
  }

  for (const game of result.games) {
    const label = `${game.homeTeamId}-${game.awayTeamId} at ${game.startsAt}`;
    if (game.homeTeamId === game.awayTeamId) violations.push(`${label} pits a team against itself`);
    if (game.durationMinutes !== settings.gameLengthMinutes)
      violations.push(`${label} has the wrong length`);
    const start = localOf(game.startsAt);
    const end = utcToZonedDateTime(new Date(endOf(game)), ZONE);
    if (!settings.daysPlayed.includes(start.weekday))
      violations.push(`${label} is on a day not played`);
    if (settings.datesOff.includes(start.date)) violations.push(`${label} is on a date off`);
    if (start.date < settings.startDate || start.date > settings.endDate)
      violations.push(`${label} is outside the season`);
    const windows = settings.fields.find((field) => field.fieldId === game.fieldId)?.windows ?? [];
    const fits =
      end.date === start.date &&
      windows.some(
        (window) =>
          window.day === start.weekday &&
          minutesOf(window.opens) <= minutesOf(start.time) &&
          minutesOf(end.time) <= minutesOf(window.closes),
      );
    if (!fits) violations.push(`${label} is outside the field's window`);
  }

  expect(violations).toEqual([]);
}

function expectAllMatchupsAccounted(
  result: GenerateResult,
  teams: ScheduleTeam[],
  settings: ScheduleSettings,
) {
  const matchupCount = buildMatchupRounds(teams, settings.matchups, [], 1).flat().length;
  expect(result.games.length + result.unplaced.length).toBe(matchupCount);
}

const pairOf = (a: string, b: string) => [a, b].sort().join('-');

function doubleheaderWeeks(games: PlannedGame[]): Map<string, string[]> {
  const byTeam = new Map<string, string[]>();
  for (const [team, appearances] of appearancesByTeam(games, [])) {
    const perDay = new Map<string, TeamAppearance[]>();
    for (const appearance of appearances) {
      perDay.set(appearance.localDate, [...(perDay.get(appearance.localDate) ?? []), appearance]);
    }
    const weeks = [...perDay.values()]
      .filter((day) => day.length === 2)
      .map((day) => day[0].weekKey);
    byTeam.set(team, weeks.sort());
  }
  return byTeam;
}

/** Even doubleheader counts, and no team doubling up in consecutive weeks while another had fewer. */
function expectFairDoubleheaders(weeksByTeam: Map<string, string[]>) {
  const counts = [...weeksByTeam.values()].map((weeks) => weeks.length);
  expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(1);
  for (const [team, weeks] of weeksByTeam) {
    for (let index = 1; index < weeks.length; index += 1) {
      const consecutive =
        Date.parse(weeks[index]) - Date.parse(weeks[index - 1]) === 7 * MS_PER_DAY;
      if (!consecutive) continue;
      const countBefore = index;
      for (const [otherTeam, otherWeeks] of weeksByTeam) {
        if (otherTeam === team) continue;
        const otherCountBefore = otherWeeks.filter((week) => week < weeks[index]).length;
        expect(otherCountBefore).toBeGreaterThanOrEqual(countBefore);
      }
    }
  }
}

/**
 * Guard against a runaway search, not a benchmark: about 200 ms locally. CPU time, not clock time,
 * since a CI runner sharing its cores with the other suites has taken over 5 seconds of clock.
 */
const MAX_SEARCH_CPU_MS = 5000;

function cpuMsSince(start: NodeJS.CpuUsage): number {
  const { user, system } = process.cpuUsage(start);
  return (user + system) / 1000;
}

describe('generateLeagueSchedule', () => {
  it('should place a six-team double round robin on two fields with balanced homes and spaced rematches', () => {
    const teams = makeTeams(6);
    const settings = settingsFor({});
    const result = generateLeagueSchedule({
      teams,
      fields: FIELDS,
      settings,
      booked: [],
      seed: 42,
    });

    expect(result.unplaced).toEqual([]);
    expect(result.games).toHaveLength(30);
    expect(result.warnings).toEqual([]);
    expectHardRules(result, settings);

    for (const team of teams) {
      const home = result.games.filter((game) => game.homeTeamId === team.id).length;
      const away = result.games.filter((game) => game.awayTeamId === team.id).length;
      expect(Math.abs(home - away)).toBeLessThanOrEqual(1);
    }

    const meetings = new Map<string, PlannedGame[]>();
    for (const game of result.games) {
      const key = pairOf(game.homeTeamId, game.awayTeamId);
      meetings.set(key, [...(meetings.get(key) ?? []), game]);
    }
    expect(meetings.size).toBe(15);
    for (const pair of meetings.values()) {
      expect(pair).toHaveLength(2);
      const [first, second] = [...pair].sort((a, b) => a.startsAt.localeCompare(b.startsAt));
      expect(second.homeTeamId).toBe(first.awayTeamId);
      expect(Date.parse(second.startsAt) - Date.parse(first.startsAt)).toBeGreaterThanOrEqual(
        21 * MS_PER_DAY,
      );
    }
  });

  it('should not use doubleheaders when the season has room without them', () => {
    const settings = settingsFor({});
    const result = generateLeagueSchedule({
      teams: makeTeams(6),
      fields: FIELDS,
      settings,
      booked: [],
      seed: 42,
    });
    for (const weeks of doubleheaderWeeks(result.games).values()) expect(weeks).toEqual([]);
  });

  it('should account for every matchup when the season is far too short', () => {
    const teams = makeTeams(6);
    const settings = settingsFor({ fieldIds: [FIELD_1], endDate: '2027-04-24', closes: '13:00' });
    const result = generateLeagueSchedule({ teams, fields: FIELDS, settings, booked: [], seed: 3 });

    expect(result.games.length + result.unplaced.length).toBe(30);
    expect(result.unplaced.length).toBeGreaterThan(0);
    expectHardRules(result, settings);
  });

  it('should share doubleheaders evenly when they are needed to fit the season', () => {
    const teams = makeTeams(5);
    // Seven Saturdays of three slots each: 21 slots for 20 games, so one team doubles up most weeks.
    const settings = settingsFor({ fieldIds: [FIELD_1], endDate: '2027-05-15', closes: '15:00' });
    const result = generateLeagueSchedule({
      teams,
      fields: FIELDS,
      settings,
      booked: [],
      seed: 11,
    });

    expect(result.unplaced).toEqual([]);
    expect(result.games).toHaveLength(20);
    expectHardRules(result, settings);

    const weeksByTeam = doubleheaderWeeks(result.games);
    const counts = [...weeksByTeam.values()].map((weeks) => weeks.length);
    expect(counts.reduce((sum, count) => sum + count, 0)).toBeGreaterThan(0);
    expectFairDoubleheaders(weeksByTeam);
  });

  // Five teams, three slots per Saturday: a Saturday without doubleheaders holds two games, so
  // 20 games over n Saturdays need at least 20 - 2n team doubleheader days.
  it.each([
    { saturdays: 8, endDate: '2027-05-22', seed: 11 },
    { saturdays: 8, endDate: '2027-05-22', seed: 23 },
    { saturdays: 9, endDate: '2027-05-29', seed: 11 },
    { saturdays: 9, endDate: '2027-05-29', seed: 23 },
  ])(
    'should use only the doubleheaders needed over $saturdays Saturdays (seed $seed)',
    ({ saturdays, endDate, seed }) => {
      const teams = makeTeams(5);
      const settings = settingsFor({ fieldIds: [FIELD_1], endDate, closes: '15:00' });
      const result = generateLeagueSchedule({ teams, fields: FIELDS, settings, booked: [], seed });

      expect(result.unplaced).toEqual([]);
      expect(result.games).toHaveLength(20);
      expectHardRules(result, settings);

      const weeksByTeam = doubleheaderWeeks(result.games);
      const total = [...weeksByTeam.values()].reduce((sum, weeks) => sum + weeks.length, 0);
      expect(total).toBeLessThanOrEqual(20 - 2 * saturdays);
      expectFairDoubleheaders(weeksByTeam);
    },
  );

  it('should spread a short schedule across a long season', () => {
    const teams = makeTeams(6);
    // Thirty Saturdays, the last on 23 October 2027; ten rounds of three games.
    const settings = settingsFor({ endDate: '2027-10-23' });
    const result = generateLeagueSchedule({
      teams,
      fields: FIELDS,
      settings,
      booked: [],
      seed: 42,
    });

    expect(result.unplaced).toEqual([]);
    expectHardRules(result, settings);

    const lastStart = result.games[result.games.length - 1].startsAt;
    expect(Date.parse('2027-10-24T00:00:00Z') - Date.parse(lastStart)).toBeLessThanOrEqual(
      28 * MS_PER_DAY,
    );

    for (const team of teams) {
      const starts = result.games
        .filter((game) => game.homeTeamId === team.id || game.awayTeamId === team.id)
        .map((game) => Date.parse(game.startsAt))
        .sort((a, b) => a - b);
      const gaps = starts.slice(1).map((start, index) => start - starts[index]);
      const averageGap = gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length;
      expect(Math.max(...gaps)).toBeLessThanOrEqual(2 * averageGap);
    }
  });

  // Leagues that only fit with doubleheaders anywhere in the season, not just at its end.
  it.each([
    {
      teams: 16,
      fieldIds: [FIELD_1, FIELD_2, FIELD_3, FIELD_4],
      endDate: '2027-05-22',
      perOpponent: 1,
    },
    { teams: 10, fieldIds: [FIELD_1, FIELD_2], endDate: '2027-06-05', perOpponent: 2 },
  ])(
    'should place every matchup for $teams teams on $fieldIds.length fields when doubleheaders are needed',
    ({ teams: teamCount, fieldIds, endDate, perOpponent }) => {
      const teams = makeTeams(teamCount);
      const settings = settingsFor({
        fieldIds,
        endDate,
        closes: '21:00',
        matchups: { mode: 'balanced', gamesPerOpponent: perOpponent },
      });
      const result = generateLeagueSchedule({
        teams,
        fields: FIELDS,
        settings,
        booked: [],
        seed: 4,
      });

      expect(result.unplaced).toEqual([]);
      expectHardRules(result, settings);
    },
  );

  it('should place thirty teams that need doubleheaders without a runaway search', () => {
    const teams = makeTeams(30);
    // Twelve weekends: 24 play days for 29 rounds, so some teams must double up.
    const settings = settingsFor({
      fieldIds: [FIELD_1, FIELD_2, FIELD_3, FIELD_4],
      daysPlayed: [0, 6],
      endDate: '2027-06-20',
      closes: '21:00',
      matchups: { mode: 'balanced', gamesPerOpponent: 1 },
    });
    const cpuAtStart = process.cpuUsage();
    const result = generateLeagueSchedule({
      teams,
      fields: FIELDS,
      settings,
      booked: [],
      seed: 30,
    });
    expect(cpuMsSince(cpuAtStart)).toBeLessThan(MAX_SEARCH_CPU_MS);

    expect(result.unplaced).toEqual([]);
    expectHardRules(result, settings);
  });

  it('should keep doubleheaders fair and near the minimum for seven teams', () => {
    const teams = makeTeams(7);
    // Ten Saturdays, 8 slots each: a day holds 3 games without doubleheaders, so 42 games need
    // 12 extra games; 4 games in a day double up at least 1 team and 5 games at least 3, so at
    // least 8 × 1 + 2 × 3 = 14 team doubleheader days.
    const settings = settingsFor({ endDate: '2027-06-05' });
    const result = generateLeagueSchedule({ teams, fields: FIELDS, settings, booked: [], seed: 7 });

    expect(result.unplaced).toEqual([]);
    expectHardRules(result, settings);
    const weeksByTeam = doubleheaderWeeks(result.games);
    const total = [...weeksByTeam.values()].reduce((sum, weeks) => sum + weeks.length, 0);
    expect(total).toBeLessThanOrEqual(14 + 2);
    expectFairDoubleheaders(weeksByTeam);
  });

  it('should never put a team in two games a day without doubleheaders', () => {
    const teams = makeTeams(5);
    const settings = settingsFor({
      fieldIds: [FIELD_1],
      endDate: '2027-05-15',
      closes: '15:00',
      allowDoubleheaders: false,
    });
    const result = generateLeagueSchedule({
      teams,
      fields: FIELDS,
      settings,
      booked: [],
      seed: 11,
    });

    expectHardRules(result, settings);
    expectAllMatchupsAccounted(result, teams, settings);
    for (const weeks of doubleheaderWeeks(result.games).values()) expect(weeks).toEqual([]);
  });

  it('should hold the weekly limit', () => {
    const teams = makeTeams(4);
    const settings = settingsFor({ daysPlayed: [3, 6], maxGamesPerWeek: 1 });
    const result = generateLeagueSchedule({ teams, fields: FIELDS, settings, booked: [], seed: 5 });

    expect(result.unplaced).toEqual([]);
    expectHardRules(result, settings);
  });

  it('should place nothing over a game another league booked on the field', () => {
    const booked: BookedGame[] = [
      {
        fieldId: FIELD_1,
        homeTeamId: 'other-1',
        awayTeamId: 'other-2',
        startsAt: '2027-04-03T14:00:00.000Z',
        endsAt: '2027-04-03T16:00:00.000Z',
        countsTowardMatchups: false,
      },
    ];
    const settings = settingsFor({});
    const result = generateLeagueSchedule({
      teams: makeTeams(6),
      fields: FIELDS,
      settings,
      booked,
      seed: 42,
    });

    expect(
      result.games.some(
        (game) => game.fieldId === FIELD_1 && game.startsAt === '2027-04-03T14:00:00.000Z',
      ),
    ).toBe(false);
    expectHardRules(result, settings, booked);
  });

  it('should keep a team out of a slot that clashes with its own booked league game', () => {
    const booked: BookedGame[] = [
      {
        fieldId: FIELD_3,
        homeTeamId: 't1',
        awayTeamId: 't2',
        startsAt: '2027-04-03T14:00:00.000Z',
        endsAt: '2027-04-03T16:00:00.000Z',
        countsTowardMatchups: true,
      },
    ];
    const teams = makeTeams(6);
    const settings = settingsFor({ allowDoubleheaders: false });
    const result = generateLeagueSchedule({ teams, fields: FIELDS, settings, booked, seed: 9 });

    expectHardRules(result, settings, booked);
    expect(result.games.length + result.unplaced.length).toBe(29);
    const t1t2 = result.games.filter(
      (game) => pairOf(game.homeTeamId, game.awayTeamId) === 't1-t2',
    );
    expect(t1t2).toHaveLength(1);
    expect(t1t2[0].homeTeamId).toBe('t2');
  });

  it('should return every matchup unplaced with a warning when no game fits a window', () => {
    const teams = makeTeams(4);
    const settings = settingsFor({ closes: '10:00' });
    let result: GenerateResult | undefined;
    expect(() => {
      result = generateLeagueSchedule({ teams, fields: FIELDS, settings, booked: [], seed: 1 });
    }).not.toThrow();

    expect(result?.games).toEqual([]);
    expect(result?.unplaced).toHaveLength(12);
    expect(result?.warnings.length).toBeGreaterThan(0);
  });

  it('should warn about too few teams and about weighted mode without two divisions', () => {
    const one = generateLeagueSchedule({
      teams: makeTeams(1),
      fields: FIELDS,
      settings: settingsFor({}),
      booked: [],
      seed: 1,
    });
    expect(one.games).toEqual([]);
    expect(one.unplaced).toEqual([]);
    expect(one.warnings.length).toBeGreaterThan(0);

    const weighted = settingsFor({
      matchups: { mode: 'division_weighted', sameDivision: 2, otherDivision: 1 },
    });
    const result = generateLeagueSchedule({
      teams: makeTeams(4),
      fields: FIELDS,
      settings: weighted,
      booked: [],
      seed: 1,
    });
    expect(result.warnings.length).toBeGreaterThan(0);
    expectHardRules(result, weighted);
  });

  it('should describe the meetings it schedules when every team is in one division', () => {
    const weighted = settingsFor({
      matchups: { mode: 'division_weighted', sameDivision: 2, otherDivision: 1 },
    });
    const teams = makeTeams(3).map((team) => ({ ...team, divisionId: 'east' }));
    const result = generateLeagueSchedule({
      teams,
      fields: FIELDS,
      settings: weighted,
      booked: [],
      seed: 1,
    });
    expect(result.games.length + result.unplaced.length).toBe(6);
    expect(result.warnings.join(' ')).not.toMatch(/every pair is played as other division/);
    expect(result.warnings.join(' ')).toMatch(/same division/);
  });

  it('should return the same schedule for the same input', () => {
    const input = {
      teams: makeTeams(7),
      fields: FIELDS,
      settings: settingsFor({}),
      booked: [],
      seed: 77,
    };
    expect(generateLeagueSchedule(input)).toEqual(generateLeagueSchedule(input));
  });

  it('should schedule thirty teams over twenty weeks without a runaway search', () => {
    const teams = makeTeams(30);
    const settings = settingsFor({
      fieldIds: [FIELD_1, FIELD_2, FIELD_3, FIELD_4],
      daysPlayed: [0, 6],
      endDate: '2027-08-15',
      matchups: { mode: 'balanced', gamesPerOpponent: 1 },
      allowDoubleheaders: false,
    });
    const cpuAtStart = process.cpuUsage();
    const result = generateLeagueSchedule({
      teams,
      fields: FIELDS,
      settings,
      booked: [],
      seed: 30,
    });
    expect(cpuMsSince(cpuAtStart)).toBeLessThan(MAX_SEARCH_CPU_MS);

    expect(result.unplaced).toEqual([]);
    expect(result.games).toHaveLength(435);
    expectHardRules(result, settings);
  });
});
