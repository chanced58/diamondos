import type { ScheduleSettings } from '../../../validation/league-schedule';
import { buildMatchupRounds, type ScheduleTeam } from '../matchups';
import { placeMatchups, type PlacementPass } from '../placement';
import { playDaysOf, toPlacementSlots } from '../placement-slots';
import { createSeededRandom } from '../random';
import { buildScheduleSlots } from '../slots';
import type { BookedGame, ScheduleField } from '../types';

const ZONES = ['America/Chicago', 'America/New_York', 'America/Los_Angeles', 'America/Phoenix'];
const MS_PER_DAY = 24 * 60 * 60 * 1000;

type Random = () => number;

const between = (random: Random, low: number, high: number) =>
  low + Math.floor(random() * (high - low + 1));
const pick = <T>(random: Random, items: T[]): T => items[Math.floor(random() * items.length)];
const pad = (value: number) => String(value).padStart(2, '0');

function fieldId(index: number): string {
  return `${index + 1}`.repeat(8) + '-1111-4111-8111-111111111111';
}

/** A random league: mixed zones, booked games, dates off, weekly limits and divisions. */
function randomConfiguration(random: Random) {
  const teams: ScheduleTeam[] = Array.from({ length: between(random, 3, 28) }, (_, index) => ({
    id: `t${index + 1}`,
    divisionId: random() < 0.3 ? null : pick(random, ['east', 'west', 'north']),
  }));
  const fields: ScheduleField[] = Array.from({ length: between(random, 1, 4) }, (_, index) => ({
    id: fieldId(index),
    timeZone: pick(random, ZONES),
  }));
  const daysPlayed = [
    ...new Set(Array.from({ length: between(random, 1, 3) }, () => between(random, 0, 6))),
  ];
  const startMs = Date.parse('2027-04-01T12:00:00Z') + between(random, 0, 30) * MS_PER_DAY;
  const spanDays = between(random, 7, 70);
  const dateOf = (offset: number) =>
    new Date(startMs + offset * MS_PER_DAY).toISOString().slice(0, 10);
  const settings: ScheduleSettings = {
    season: 'Random',
    startDate: dateOf(0),
    endDate: dateOf(spanDays),
    daysPlayed,
    fields: fields.map((field) => ({
      fieldId: field.id,
      windows: daysPlayed.map((day) => {
        const opens = between(random, 8, 12);
        return {
          day,
          opens: `${pad(opens)}:00`,
          closes: `${pad(Math.min(23, opens + between(random, 2, 10)))}:00`,
        };
      }),
    })),
    gameLengthMinutes: pick(random, [60, 90, 120, 135, 180]),
    datesOff: Array.from({ length: between(random, 0, 3) }, () =>
      dateOf(between(random, 0, spanDays)),
    ),
    matchups:
      random() < 0.6
        ? { mode: 'balanced', gamesPerOpponent: between(random, 1, 2) }
        : {
            mode: 'division_weighted',
            sameDivision: between(random, 1, 2),
            otherDivision: between(random, 0, 1),
          },
    allowDoubleheaders: random() < 0.7,
    maxGamesPerWeek: random() < 0.5 ? null : between(random, 1, 3),
  };
  const booked: BookedGame[] = Array.from({ length: between(random, 0, 6) }, () => {
    const starts =
      startMs + between(random, 0, spanDays) * MS_PER_DAY + between(random, -4, 10) * 3600 * 1000;
    return {
      fieldId: random() < 0.8 ? pick(random, fields).id : null,
      homeTeamId: random() < 0.6 ? pick(random, teams).id : 'other-1',
      awayTeamId: random() < 0.6 ? pick(random, teams).id : 'other-2',
      startsAt: new Date(starts).toISOString(),
      endsAt: new Date(starts + 2 * 3600 * 1000).toISOString(),
      countsTowardMatchups: random() < 0.5,
    };
  }).filter((game) => game.homeTeamId !== game.awayTeamId);
  return { teams, fields, settings, booked };
}

function randomPass(random: Random, playDays: number[]): PlacementPass {
  const fromDay =
    playDays.length === 0 ? null : pick(random, [null, playDays[0], pick(random, playDays)]);
  return {
    spread: random() < 0.5,
    doubleheadersFromDay: fromDay,
    doubleheaderCost: pick(random, [0, 300, 3000]),
    fairness: pick(random, [1, 0.01]),
  };
}

describe('placeMatchups', () => {
  it('should place exactly as it would without reusing slot choices within a round', () => {
    const random = createSeededRandom(2027);
    for (let configuration = 0; configuration < 150; configuration += 1) {
      const { teams, fields, settings, booked } = randomConfiguration(random);
      const slots = toPlacementSlots(buildScheduleSlots(settings, fields, booked), fields);
      const rounds = buildMatchupRounds(teams, settings.matchups, booked, configuration);
      const pass = randomPass(random, playDaysOf(slots));
      const teamIds = teams.map((team) => team.id);
      const place = (reuseChoices: boolean) =>
        placeMatchups(rounds, slots, teamIds, booked, fields, settings.maxGamesPerWeek, pass, {
          reuseChoices,
        });

      const cached = place(true);
      const uncached = place(false);
      expect({ configuration, placed: cached.placed, unplaced: cached.unplaced }).toEqual({
        configuration,
        placed: uncached.placed,
        unplaced: uncached.unplaced,
      });
    }
  });

  it('should place exactly as it would without reusing choices under the original rules', () => {
    const random = createSeededRandom(1931);
    for (let configuration = 0; configuration < 100; configuration += 1) {
      const { teams, fields, settings, booked } = randomConfiguration(random);
      const slots = toPlacementSlots(buildScheduleSlots(settings, fields, booked), fields);
      const rounds = buildMatchupRounds(teams, settings.matchups, booked, configuration);
      const pass = randomPass(random, playDaysOf(slots));
      const teamIds = teams.map((team) => team.id);
      const place = (reuseChoices: boolean) =>
        placeMatchups(rounds, slots, teamIds, booked, fields, settings.maxGamesPerWeek, pass, {
          reuseChoices,
          compactDays: false,
        });

      const cached = place(true);
      const uncached = place(false);
      expect({ configuration, placed: cached.placed, unplaced: cached.unplaced }).toEqual({
        configuration,
        placed: uncached.placed,
        unplaced: uncached.unplaced,
      });
    }
  });
});
