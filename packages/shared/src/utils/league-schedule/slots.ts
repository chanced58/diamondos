import type { ScheduleSettings } from '../../validation/league-schedule';
import { zonedDateTimeToUtc } from '../date';
import type { BookedGame, ScheduleField, ScheduleSlot } from './types';

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const MS_PER_MINUTE = 60 * 1000;

function toNoonUtcMs(date: string): number {
  return Date.parse(`${date}T12:00:00Z`);
}

function toDateString(noonUtcMs: number): string {
  return new Date(noonUtcMs).toISOString().slice(0, 10);
}

function minutesOf(time: string): number {
  const [hours, minutes] = time.split(':');
  return Number(hours) * 60 + Number(minutes);
}

function formatTime(totalMinutes: number): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${pad(Math.floor(totalMinutes / 60))}:${pad(totalMinutes % 60)}`;
}

/** Monday of the Monday-Sunday week holding `noonUtcMs`, as a local date. */
function weekKeyFor(noonUtcMs: number): string {
  const daysSinceMonday = (new Date(noonUtcMs).getUTCDay() + 6) % 7;
  return toDateString(noonUtcMs - daysSinceMonday * MS_PER_DAY);
}

function overlapsBooking(startMs: number, endMs: number, fieldId: string, booked: BookedGame[]): boolean {
  return booked.some(
    (game) =>
      game.fieldId === fieldId && startMs < Date.parse(game.endsAt) && Date.parse(game.startsAt) < endMs,
  );
}

/**
 * Turns each chosen field's open windows into the game start slots a league can
 * schedule into: games packed back-to-back from opening while they end by
 * closing, minus anything overlapping a booking on the same field.
 */
export function buildScheduleSlots(
  settings: ScheduleSettings,
  fields: ScheduleField[],
  booked: BookedGame[],
): ScheduleSlot[] {
  const zoneByField = new Map(fields.map((field) => [field.id, field.timeZone]));
  const daysPlayed = new Set(settings.daysPlayed);
  const datesOff = new Set(settings.datesOff);
  const length = settings.gameLengthMinutes;
  const slots: ScheduleSlot[] = [];

  const lastMs = toNoonUtcMs(settings.endDate);
  for (let dayMs = toNoonUtcMs(settings.startDate); dayMs <= lastMs; dayMs += MS_PER_DAY) {
    const localDate = toDateString(dayMs);
    const weekday = new Date(dayMs).getUTCDay();
    if (!daysPlayed.has(weekday) || datesOff.has(localDate)) continue;
    const weekKey = weekKeyFor(dayMs);

    for (const field of settings.fields) {
      const timeZone = zoneByField.get(field.fieldId);
      if (!timeZone) continue;
      for (const window of field.windows) {
        if (window.day !== weekday) continue;
        const closesAt = minutesOf(window.closes);
        for (let start = minutesOf(window.opens); start + length <= closesAt; start += length) {
          const startsAtMs = Date.parse(zonedDateTimeToUtc(localDate, formatTime(start), timeZone));
          const endsAtMs = startsAtMs + length * MS_PER_MINUTE;
          if (overlapsBooking(startsAtMs, endsAtMs, field.fieldId, booked)) continue;
          slots.push({
            fieldId: field.fieldId,
            startsAt: new Date(startsAtMs).toISOString(),
            endsAt: new Date(endsAtMs).toISOString(),
            localDate,
            weekKey,
          });
        }
      }
    }
  }

  return slots.sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.fieldId.localeCompare(b.fieldId));
}
