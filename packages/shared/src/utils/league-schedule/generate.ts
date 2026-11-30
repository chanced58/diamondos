import type { ScheduleSettings } from '../../validation/league-schedule';
import { isValidTimeZone } from '../date';
import { assignHomeTeams } from './home-away';
import { buildMatchupRounds, type Matchup, type ScheduleTeam } from './matchups';
import { placeMatchups, type PlacementPass, type PlacementResult } from './placement';
import { isBetter, isBetterOverall } from './placement-ranking';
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
        'Division weighted matchups work best with teams in at least two divisions; teams in the same division still meet the same-division number of times, and every other pair the other-division number.',
      );
    }
  }
  const unknownZones = fields.filter((field) => !isValidTimeZone(field.timeZone));
  if (unknownZones.length > 0) warnings.push('Fields with an unknown time zone were left out.');
  return warnings;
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

type Found = { result: PlacementResult; pass: PlacementPass };

/**
 * Without doubleheaders, spread across the season, else as early as the rounds
 * allow. Only if matchups are still left over: doubleheaders on the last k play
 * days, with k grown (doubling, then a binary search, then a few wider) to the
 * smallest that places everything, and doubleheaders on any day at several
 * costs. `isBetter` picks among them all; the pass that placed it comes back too.
 */
function findPlacement(run: RunPass, playDays: number[], allowDoubleheaders: boolean): Found {
  const spreadPass = { spread: true, doubleheadersFromDay: null, doubleheaderCost: 0, fairness: 1 };
  let best: Found = { result: run(spreadPass), pass: spreadPass };
  if (best.result.unplaced.length === 0) return best;
  const tryPass = (pass: PlacementPass) => {
    const result = run(pass);
    if (isBetter(result, best.result)) best = { result, pass };
    return result.unplaced.length === 0;
  };
  tryPass({ spread: false, doubleheadersFromDay: null, doubleheaderCost: 0, fairness: 1 });
  if (best.result.unplaced.length === 0 || !allowDoubleheaders || playDays.length === 0) {
    return best;
  }

  const lastDays = playDays.length;
  const placesAllInLastDays = (dayCount: number) =>
    tryPass({
      spread: false,
      doubleheadersFromDay: playDays[lastDays - dayCount],
      doubleheaderCost: WINDOWED_DOUBLEHEADER_COST,
      fairness: 1,
    });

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
    tryPass({ spread: false, doubleheadersFromDay: playDays[0], ...costs });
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
  const runWith =
    (compactDays: boolean): RunPass =>
    (pass) =>
      placeMatchups(rounds, slots, teamIds, booked, fields, settings.maxGamesPerWeek, pass, {
        compactDays,
      });
  const playDays = playDaysOf(slots);
  const compact = runWith(true);
  // Compact days with fields shared, when the season fits without doubleheaders.
  let best = findPlacement(compact, playDays, false).result;
  if (best.unplaced.length > 0) {
    // Otherwise the original placement rules and their doubleheader search decide:
    // fitting games and fair, few doubleheaders rank above sharing fields. The
    // compact rules are tried again with the pass that won, and keep the result
    // when it ranks as well and is more compact or shares fields more evenly.
    const original = findPlacement(runWith(false), playDays, settings.allowDoubleheaders);
    const compactCandidates = [best];
    if (original.pass.doubleheadersFromDay !== null) compactCandidates.push(compact(original.pass));
    best = original.result;
    for (const candidate of compactCandidates) {
      if (isBetterOverall(candidate, best, slots)) best = candidate;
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
