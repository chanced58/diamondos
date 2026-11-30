import type { ScheduleSettings } from '../../validation/league-schedule';
import type { PlannedGame } from './generate';
import { localMomentOf, minutesOfTime, weekdayOf, zoneForField, zoneForGame } from './local-time';
import type { BookedGame, ScheduleField } from './types';

export type DraftFlag =
  | 'outside_window'
  | 'day_not_played'
  | 'date_off'
  | 'over_daily_limit'
  | 'over_weekly_limit';
export type DraftCheck = { blocking: 'field_overlap' | 'team_overlap' | null; flags: DraftFlag[] };

const MS_PER_MINUTE = 60 * 1000;

type OtherGame = {
  homeTeamId: string;
  awayTeamId: string;
  fieldId: string | null;
  startMs: number;
  endMs: number;
  /** A booked game's own zone (see `BookedGame.timeZone`). */
  timeZone?: string | null;
};

function toOtherGames(others: PlannedGame[], booked: BookedGame[]): OtherGame[] {
  return [
    ...others.map((game) => ({
      homeTeamId: game.homeTeamId,
      awayTeamId: game.awayTeamId,
      fieldId: game.fieldId,
      startMs: Date.parse(game.startsAt),
      endMs: Date.parse(game.startsAt) + game.durationMinutes * MS_PER_MINUTE,
    })),
    ...booked.map((game) => ({
      homeTeamId: game.homeTeamId,
      awayTeamId: game.awayTeamId,
      fieldId: game.fieldId,
      startMs: Date.parse(game.startsAt),
      endMs: Date.parse(game.endsAt),
      timeZone: game.timeZone,
    })),
  ];
}

function opponentIn(game: OtherGame, team: string): string | null {
  if (game.homeTeamId === team) return game.awayTeamId;
  if (game.awayTeamId === team) return game.homeTeamId;
  return null;
}

function fitsWindow(
  game: PlannedGame,
  settings: ScheduleSettings,
  fields: ScheduleField[],
): boolean {
  const settingsField = settings.fields.find((field) => field.fieldId === game.fieldId);
  if (!settingsField) return false;
  const zone = zoneForField(game.fieldId, fields);
  const start = localMomentOf(game.startsAt, zone);
  const end = localMomentOf(Date.parse(game.startsAt) + game.durationMinutes * MS_PER_MINUTE, zone);
  if (end.localDate !== start.localDate) return false;
  const weekday = weekdayOf(start.localDate);
  return settingsField.windows.some(
    (window) =>
      window.day === weekday &&
      minutesOfTime(window.opens) <= minutesOfTime(start.time) &&
      minutesOfTime(end.time) <= minutesOfTime(window.closes),
  );
}

function limitFlags(
  game: PlannedGame,
  others: OtherGame[],
  settings: ScheduleSettings,
  fields: ScheduleField[],
): DraftFlag[] {
  const local = localMomentOf(game.startsAt, zoneForField(game.fieldId, fields));
  const dailyLimit = settings.allowDoubleheaders ? 2 : 1;
  let overDaily = false;
  let overWeekly = false;
  for (const [team, opponent] of [
    [game.homeTeamId, game.awayTeamId],
    [game.awayTeamId, game.homeTeamId],
  ]) {
    let sameDay = 0;
    let sameWeek = 0;
    for (const other of others) {
      const otherOpponent = opponentIn(other, team);
      if (otherOpponent === null) continue;
      const otherLocal = localMomentOf(other.startMs, zoneForGame(other, fields));
      if (otherLocal.weekKey === local.weekKey) sameWeek += 1;
      if (otherLocal.localDate !== local.localDate) continue;
      sameDay += 1;
      if (otherOpponent === opponent) overDaily = true;
    }
    if (sameDay + 1 > dailyLimit) overDaily = true;
    if (settings.maxGamesPerWeek !== null && sameWeek + 1 > settings.maxGamesPerWeek)
      overWeekly = true;
  }
  const flags: DraftFlag[] = [];
  if (overDaily) flags.push('over_daily_limit');
  if (overWeekly) flags.push('over_weekly_limit');
  return flags;
}

/**
 * Checks one draft game against the other draft games (`others`, without the
 * game itself), the booked games and the settings. Only an overlap blocks it;
 * a broken setting is a flag, so a hand-placed make-up game can stand.
 */
export function checkPlannedGame(
  game: PlannedGame,
  others: PlannedGame[],
  booked: BookedGame[],
  settings: ScheduleSettings,
  fields: ScheduleField[],
): DraftCheck {
  const startMs = Date.parse(game.startsAt);
  const endMs = startMs + game.durationMinutes * MS_PER_MINUTE;
  const otherGames = toOtherGames(others, booked);
  const overlapping = otherGames.filter((other) => other.startMs < endMs && startMs < other.endMs);

  let blocking: DraftCheck['blocking'] = null;
  if (overlapping.some((other) => other.fieldId === game.fieldId)) blocking = 'field_overlap';
  else if (
    overlapping.some(
      (other) => opponentIn(other, game.homeTeamId) || opponentIn(other, game.awayTeamId),
    )
  ) {
    blocking = 'team_overlap';
  }

  const local = localMomentOf(game.startsAt, zoneForField(game.fieldId, fields));
  const flags: DraftFlag[] = [];
  if (!fitsWindow(game, settings, fields)) flags.push('outside_window');
  if (!settings.daysPlayed.includes(weekdayOf(local.localDate))) flags.push('day_not_played');
  if (settings.datesOff.includes(local.localDate)) flags.push('date_off');
  flags.push(...limitFlags(game, otherGames, settings, fields));
  return { blocking, flags };
}
