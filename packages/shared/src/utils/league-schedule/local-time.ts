import { isValidTimeZone, utcToZonedDateTime } from '../date';
import type { ScheduleField } from './types';

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** Monday of the Monday-Sunday week holding a local date (YYYY-MM-DD). */
export function weekKeyOf(localDate: string): string {
  const noonMs = Date.parse(`${localDate}T12:00:00Z`);
  const daysSinceMonday = (new Date(noonMs).getUTCDay() + 6) % 7;
  return new Date(noonMs - daysSinceMonday * MS_PER_DAY).toISOString().slice(0, 10);
}

export function weekdayOf(localDate: string): number {
  return new Date(`${localDate}T12:00:00Z`).getUTCDay();
}

export function dayNumberOf(localDate: string): number {
  return Math.round(Date.parse(`${localDate}T00:00:00Z`) / MS_PER_DAY);
}

/**
 * A game's zone: its field's, else the first field's (games without a field), else UTC. An
 * unknown zone reads as UTC rather than the machine's zone, so results never depend on the host.
 */
export function zoneForField(fieldId: string | null, fields: ScheduleField[]): string {
  const field = fields.find((candidate) => candidate.id === fieldId) ?? fields[0];
  return field && isValidTimeZone(field.timeZone) ? field.timeZone : 'UTC';
}

/** A booked game's zone: its own when known and valid, else its field's (`zoneForField`). */
export function zoneForGame(
  game: { fieldId: string | null; timeZone?: string | null },
  fields: ScheduleField[],
): string {
  return game.timeZone && isValidTimeZone(game.timeZone)
    ? game.timeZone
    : zoneForField(game.fieldId, fields);
}

export type LocalMoment = { localDate: string; time: string; weekKey: string };

export function localMomentOf(instant: string | number, timeZone: string): LocalMoment {
  const { date, time } = utcToZonedDateTime(new Date(instant), timeZone);
  return { localDate: date, time, weekKey: weekKeyOf(date) };
}

export function minutesOfTime(time: string): number {
  const [hours, minutes] = time.split(':');
  return Number(hours) * 60 + Number(minutes);
}
