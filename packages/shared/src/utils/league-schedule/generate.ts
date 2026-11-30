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

const NO_SLOTS_WARNING = 'No game fits the chosen days, fields and hours.';

/**
 * The warnings `generateLeagueSchedule` gives for this input, without placing
 * anything, so a saved draft can show them again when it loads.
 */
export function scheduleWarnings(input: Omit<GenerateInput, 'seed'>): string[] {
  const { teams, settings, booked } = input;
  const warnings = collectWarnings(teams, input.fields, settings);
  if (teams.length < 2) return warnings;
  const fields = input.fields.filter((field) => isValidTimeZone(field.timeZone));
  if (buildScheduleSlots(settings, fields, booked).length === 0) warnings.push(NO_SLOTS_WARNING);
  return warnings;
}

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

const MS_PER_WEEK = 7 * 24 * 60 * 60 * 1000;

/**
 * Breaches of "never the same team in consecutive weeks while another team has
 * had fewer": for each team's doubleheader in the week after its previous one,
 * one per other team that had fewer doubleheaders before that week.
 */
function consecutiveWeekBreaches(result: PlacementResult): number {
  let breaches = 0;
  const weeksByTeam = [...result.doubleheaderWeeksByTeam];
  for (const [team, weeks] of weeksByTeam) {
    for (let index = 1; index < weeks.length; index += 1) {
      if (Date.parse(weeks[index]) - Date.parse(weeks[index - 1]) !== MS_PER_WEEK) continue;
      for (const [otherTeam, otherWeeks] of weeksByTeam) {
        if (otherTeam === team) continue;
        if (otherWeeks.filter((week) => week < weeks[index]).length < index) breaches += 1;
      }
    }
  }
  return breaches;
}

/** Unfairness: consecutive-week breaches plus how far the counts spread beyond one. */
function doubleheaderUnfairness(result: PlacementResult): number {
  return consecutiveWeekBreaches(result) + Math.max(0, doubleheaderSpread(result) - 1);
}

/** Fewest unplaced always wins; then the fairest doubleheaders, the fewest, the most even. */
function isBetter(candidate: PlacementResult, best: PlacementResult): boolean {
  if (candidate.unplaced.length !== best.unplaced.length) {
    return candidate.unplaced.length < best.unplaced.length;
  }
  const unfairnessDifference = doubleheaderUnfairness(candidate) - doubleheaderUnfairness(best);
  if (unfairnessDifference !== 0) return unfairnessDifference < 0;
  const totalDifference = totalDoubleheaders(candidate) - totalDoubleheaders(best);
  if (totalDifference !== 0) return totalDifference < 0;
  return doubleheaderSpread(candidate) < doubleheaderSpread(best);
}

type RunPass = (pass: PlacementPass) => PlacementResult;

/**
 * Doubleheaders limited to the last k days cost three days' waiting per team,
 * so a slot that doubles up one team beats one that doubles up two.
 */
const WINDOWED_DOUBLEHEADER_COST = 300;
/** A few windows wider than the smallest that fits are tried as well. */
const WIDER_WINDOWS_TRIED = 3;
/**
 * Doubleheaders allowed on any day, from dear to free; the last lets fairness
 * give way. Tight leagues fit only with these.
 */
const WHOLE_SEASON_DOUBLEHEADER_PASSES = [
  { doubleheaderCost: 3000, fairness: 1 },
  { doubleheaderCost: 600, fairness: 1 },
  { doubleheaderCost: 0, fairness: 1 },
  { doubleheaderCost: 0, fairness: 0.01 },
];

/**
 * Without doubleheaders, spread across the season, else as early as the rounds
 * allow. Only if matchups are still left over: doubleheaders on the last k play
 * days, with k grown (doubling, then a binary search, then a few wider) to the
 * smallest that places everything, and doubleheaders on any day at several
 * costs. `isBetter` picks among them all.
 */
function findPlacement(run: RunPass, playDays: number[], allowDoubleheaders: boolean) {
  let best = run({ spread: true, doubleheadersFromDay: null, doubleheaderCost: 0, fairness: 1 });
  if (best.unplaced.length === 0) return best;
  const consider = (candidate: PlacementResult) => {
    if (isBetter(candidate, best)) best = candidate;
    return candidate.unplaced.length === 0;
  };
  consider(run({ spread: false, doubleheadersFromDay: null, doubleheaderCost: 0, fairness: 1 }));
  if (best.unplaced.length === 0 || !allowDoubleheaders || playDays.length === 0) return best;

  const lastDays = playDays.length;
  const placesAllInLastDays = (dayCount: number) =>
    consider(
      run({
        spread: false,
        doubleheadersFromDay: playDays[lastDays - dayCount],
        doubleheaderCost: WINDOWED_DOUBLEHEADER_COST,
        fairness: 1,
      }),
    );

  let failed = 0;
  let dayCount = 1;
  while (dayCount <= lastDays && !placesAllInLastDays(dayCount)) {
    failed = dayCount;
    dayCount = dayCount === lastDays ? lastDays + 1 : Math.min(lastDays, dayCount * 2);
  }
  if (dayCount <= lastDays) {
    while (dayCount - failed > 1) {
      const middle = Math.floor((failed + dayCount) / 2);
      if (placesAllInLastDays(middle)) dayCount = middle;
      else failed = middle;
    }
    const widest = Math.min(lastDays, dayCount + WIDER_WINDOWS_TRIED);
    for (let wider = dayCount + 1; wider <= widest; wider += 1) placesAllInLastDays(wider);
  }

  for (const costs of WHOLE_SEASON_DOUBLEHEADER_PASSES) {
    consider(run({ spread: false, doubleheadersFromDay: playDays[0], ...costs }));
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
  if (slots.length === 0) warnings.push(NO_SLOTS_WARNING);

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
