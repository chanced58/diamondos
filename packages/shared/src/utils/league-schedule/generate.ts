import type { ScheduleSettings } from '../../validation/league-schedule';
import { isValidTimeZone } from '../date';
import { assignHomeTeams } from './home-away';
import { buildMatchupRounds, type Matchup, type ScheduleTeam } from './matchups';
import { placeMatchups, toPlacementSlots, type PlacementPass, type PlacementResult } from './placement';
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

const NO_DOUBLEHEADERS: PlacementPass = { doubleheaderCost: null, fairness: 1 };
/**
 * Tried in order when doubleheaders are allowed and the season does not fit
 * without them: each costs less than the one before (a cost of 600 is six days
 * of waiting), and the last lets fairness give way to placing every matchup.
 */
const DOUBLEHEADER_PASSES: PlacementPass[] = [
  { doubleheaderCost: 3000, fairness: 1 },
  { doubleheaderCost: 600, fairness: 1 },
  { doubleheaderCost: 0, fairness: 1 },
  { doubleheaderCost: 0, fairness: 0.01 },
];

function collectWarnings(teams: ScheduleTeam[], fields: ScheduleField[], settings: ScheduleSettings): string[] {
  const warnings: string[] = [];
  if (teams.length < 2) warnings.push('A schedule needs at least two teams.');
  if (settings.matchups.mode === 'division_weighted') {
    const divisions = new Set(teams.map((team) => team.divisionId).filter((id) => id !== null));
    if (divisions.size < 2) {
      warnings.push('Division weighted matchups need at least two divisions; every pair is played as other division.');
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

/** Fewest unplaced, then the most even doubleheaders, then the fewest. */
function isBetter(candidate: PlacementResult, best: PlacementResult): boolean {
  if (candidate.unplaced.length !== best.unplaced.length) return candidate.unplaced.length < best.unplaced.length;
  const spreadDifference = doubleheaderSpread(candidate) - doubleheaderSpread(best);
  if (spreadDifference !== 0) return spreadDifference < 0;
  return totalDoubleheaders(candidate) < totalDoubleheaders(best);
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

  // Doubleheaders are used only when the season does not fit without them.
  let best = run(NO_DOUBLEHEADERS);
  if (settings.allowDoubleheaders && best.unplaced.length > 0 && slots.length > 0) {
    for (const pass of DOUBLEHEADER_PASSES) {
      const candidate = run(pass);
      if (isBetter(candidate, best)) best = candidate;
    }
  }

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
