import type { ScheduleSettings } from '../../validation/league-schedule';
import { zonedDateTimeToUtc } from '../date';
import { localMomentOf, weekKeyOf } from './local-time';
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

/**
 * Whether the local day has a clock change: its midnight-to-midnight span is
 * not 24 hours. Only then can a converted start or end leave its window.
 */
function hasClockChange(localDate: string, timeZone: string): boolean {
  const nextDate = toDateString(toNoonUtcMs(localDate) + MS_PER_DAY);
  const span =
    Date.parse(zonedDateTimeToUtc(nextDate, '00:00', timeZone)) -
    Date.parse(zonedDateTimeToUtc(localDate, '00:00', timeZone));
  return span !== MS_PER_DAY;
}

/** On a clock-change day: the game starts and ends on the local day, inside the window. */
function staysInWindow(
  startsAtMs: number,
  endsAtMs: number,
  localDate: string,
  opensAt: number,
  closesAt: number,
  timeZone: string,
): boolean {
  const start = localMomentOf(startsAtMs, timeZone);
  const end = localMomentOf(endsAtMs, timeZone);
  return (
    start.localDate === localDate &&
    end.localDate === localDate &&
    minutesOf(start.time) >= opensAt &&
    minutesOf(end.time) <= closesAt
  );
}

function overlapsBooking(
  startMs: number,
  endMs: number,
  fieldId: string,
  booked: BookedGame[],
): boolean {
  return booked.some(
    (game) =>
      game.fieldId === fieldId &&
      startMs < Date.parse(game.endsAt) &&
      Date.parse(game.startsAt) < endMs,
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
    const weekKey = weekKeyOf(localDate);

    for (const field of settings.fields) {
      const timeZone = zoneByField.get(field.fieldId);
      if (!timeZone) continue;
      let clockChange: boolean | null = null;
      for (const window of field.windows) {
        if (window.day !== weekday) continue;
        const opensAt = minutesOf(window.opens);
        const closesAt = minutesOf(window.closes);
        for (let start = opensAt; start + length <= closesAt; start += length) {
          const startsAtMs = Date.parse(zonedDateTimeToUtc(localDate, formatTime(start), timeZone));
          const endsAtMs = startsAtMs + length * MS_PER_MINUTE;
          clockChange ??= hasClockChange(localDate, timeZone);
          if (
            clockChange &&
            !staysInWindow(startsAtMs, endsAtMs, localDate, opensAt, closesAt, timeZone)
          ) {
            continue;
          }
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

  return slots.sort(
    (a, b) => a.startsAt.localeCompare(b.startsAt) || a.fieldId.localeCompare(b.fieldId),
  );
}
