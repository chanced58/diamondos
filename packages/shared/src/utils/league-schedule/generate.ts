import type { ScheduleSettings } from '../../validation/league-schedule';
import { isValidTimeZone } from '../date';
import { assignHomeTeams } from './home-away';
import { buildMatchupRounds, type Matchup, type ScheduleTeam } from './matchups';
import { placeMatchups, type PlacementPass, type PlacementResult } from './placement';
import { playDaysOf, toPlacementSlots } from './placement-slots';
import { buildScheduleSlots } from './slots';
import type { BookedGame, ScheduleField } from './types';

export type PlannedGame = {
  homeTeamId: string;
  awayTeamId: string;
  fieldId: string;
  startsAt: string;
  durationMinutes: number;
};
export type GenerateInput = {
  teams: ScheduleTeam[];
  fields: ScheduleField[];
  settings: ScheduleSettings;
  booked: BookedGame[];
  seed: number;
};
export type GenerateResult = {
  games: PlannedGame[];
  unplaced: { teamA: string; teamB: string; sameDivision: boolean }[];
  warnings: string[];
};

const WIDER_WINDOWS_TRIED = 3;
/** Lets doubleheader fairness give way to placing every matchup. */
const LAST_RESORT_FAIRNESS = 0.01;

function collectWarnings(
  teams: ScheduleTeam[],
  fields: ScheduleField[],
  settings: ScheduleSettings,
): string[] {
  const warnings: string[] = [];
  if (teams.length < 2) warnings.push('A schedule needs at least two teams.');
  if (settings.matchups.mode === 'division_weighted') {
    const divisions = new Set(teams.map((team) => team.divisionId).filter((id) => id !== null));
    if (divisions.size < 2) {
      warnings.push(
        'Division weighted matchups need at least two divisions; every pair is played as other division.',
      );
    }
  }
  const unknownZones = fields.filter((field) => !isValidTimeZone(field.timeZone));
  if (unknownZones.length > 0) warnings.push('Fields with an unknown time zone were left out.');
  return warnings;
}

function doubleheaderSpread(result: PlacementResult): number {
  const counts = [...result.doubleheadersByTeam.values()];
  return counts.length === 0 ? 0 : Math.max(...counts) - Math.min(...counts);
}

function totalDoubleheaders(result: PlacementResult): number {
  return [...result.doubleheadersByTeam.values()].reduce((sum, count) => sum + count, 0);
}

/** Fewest unplaced, then the fewest doubleheaders, then the most even. */
function isBetter(candidate: PlacementResult, best: PlacementResult): boolean {
  if (candidate.unplaced.length !== best.unplaced.length) {
    return candidate.unplaced.length < best.unplaced.length;
  }
  const totalDifference = totalDoubleheaders(candidate) - totalDoubleheaders(best);
  if (totalDifference !== 0) return totalDifference < 0;
  return doubleheaderSpread(candidate) < doubleheaderSpread(best);
}

type RunPass = (pass: PlacementPass) => PlacementResult;

/**
 * Without doubleheaders, spread across the season, else as early as the rounds
 * allow. Only if matchups are still left over, doubleheaders are allowed on the
 * last k play days, with k grown (doubling, then a binary search) to the
 * smallest that places everything, so they are used only where needed. If
 * nothing places everything, a last pass lets fairness give way.
 */
function findPlacement(run: RunPass, playDays: number[], allowDoubleheaders: boolean) {
  let best = run({ spread: true, doubleheadersFromDay: null, fairness: 1 });
  if (best.unplaced.length === 0) return best;
  const early = run({ spread: false, doubleheadersFromDay: null, fairness: 1 });
  if (isBetter(early, best)) best = early;
  if (best.unplaced.length === 0 || !allowDoubleheaders || playDays.length === 0) return best;

  const lastDays = playDays.length;
  const placesAll = (dayCount: number, fairness: number) => {
    const fromDay = playDays[lastDays - dayCount];
    const candidate = run({ spread: false, doubleheadersFromDay: fromDay, fairness });
    if (isBetter(candidate, best)) best = candidate;
    return candidate.unplaced.length === 0;
  };

  let failed = 0;
  let dayCount = 1;
  while (!placesAll(dayCount, 1)) {
    if (dayCount === lastDays) {
      placesAll(lastDays, LAST_RESORT_FAIRNESS);
      return best;
    }
    failed = dayCount;
    dayCount = Math.min(lastDays, dayCount * 2);
  }
  while (dayCount - failed > 1) {
    const middle = Math.floor((failed + dayCount) / 2);
    if (placesAll(middle, 1)) dayCount = middle;
    else failed = middle;
  }
  // The fixed round order can force two teams to double up on one day; a slightly wider window
  // sometimes needs fewer doubleheaders in all, so a few wider ones are tried too.
  for (
    let wider = dayCount + 1;
    wider <= Math.min(lastDays, dayCount + WIDER_WINDOWS_TRIED);
    wider += 1
  ) {
    placesAll(wider, 1);
  }
  return best;
}

function toUnplaced(matchup: Matchup): GenerateResult['unplaced'][number] {
  return { teamA: matchup.teamA, teamB: matchup.teamB, sameDivision: matchup.sameDivision };
}

/**
 * Places a league's required matchups into its field slots. Pure and
 * deterministic for the same input. Every returned game holds the hard rules;
 * a matchup with no legal slot comes back in `unplaced`.
 */
export function generateLeagueSchedule(input: GenerateInput): GenerateResult {
  const { teams, settings, booked, seed } = input;
  const fields = input.fields.filter((field) => isValidTimeZone(field.timeZone));
  const warnings = collectWarnings(teams, input.fields, settings);
  const rounds = buildMatchupRounds(teams, settings.matchups, booked, seed);
  if (teams.length < 2) return { games: [], unplaced: [], warnings };

  const slots = toPlacementSlots(buildScheduleSlots(settings, fields, booked), fields);
  if (slots.length === 0) warnings.push('No game fits the chosen days, fields and hours.');

  const teamIds = teams.map((team) => team.id);
  const run = (pass: PlacementPass) =>
    placeMatchups(rounds, slots, teamIds, booked, fields, settings.maxGamesPerWeek, pass);
  const best = findPlacement(run, playDaysOf(slots), settings.allowDoubleheaders);

  const unsided = best.placed.map(({ matchup, slotIndex }) => ({
    teamA: matchup.teamA,
    teamB: matchup.teamB,
    startsAt: slots[slotIndex].startsAt,
    fieldId: slots[slotIndex].fieldId,
  }));
  const sides = assignHomeTeams(unsided, booked, teamIds, seed);
  const games = unsided
    .map((game, index) => ({
      ...sides[index],
      fieldId: game.fieldId,
      startsAt: game.startsAt,
      durationMinutes: settings.gameLengthMinutes,
    }))
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.fieldId.localeCompare(b.fieldId));

  return { games, unplaced: best.unplaced.map(toUnplaced), warnings };
}
