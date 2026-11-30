import { formatInTimeZone, utcToZonedDateTime, type DraftFlag } from '@baseball/shared';
import type { DraftGameView } from '@/lib/services/league-schedule/schedule-drafts';
import type { PlayingField } from '@/lib/services/playing-fields/playing-fields';

/**
 * Pure helpers for showing a schedule draft. Every game is shown in its
 * field's time zone, never the browser's; a game whose field is gone falls
 * back to UTC (said so on the row) rather than the viewer's zone.
 */

export const FLAG_LABELS: Record<DraftFlag, string> = {
  outside_window: 'Outside hours',
  day_not_played: 'Day not played',
  date_off: 'Date off',
  over_daily_limit: 'Over daily limit',
  over_weekly_limit: 'Over weekly limit',
};

export const BLOCKING_LABELS: Record<NonNullable<DraftGameView['check']['blocking']>, string> = {
  field_overlap: 'Field clash',
  team_overlap: 'Team clash',
};

export const FALLBACK_ZONE = 'UTC';

export interface DisplayGame {
  game: DraftGameView;
  field: PlayingField | null;
  timeZone: string;
  /** Local date and time in the field's zone, as YYYY-MM-DD and HH:MM. */
  date: string;
  time: string;
  timeLabel: string;
  fieldLabel: string;
}

export interface DateGroup {
  date: string;
  heading: string;
  games: DisplayGame[];
}

export function nameMap(rows: { id: string; name: string }[]): Map<string, string> {
  return new Map(rows.map((row) => [row.id, row.name]));
}

/** "Sat 3 Apr" for a YYYY-MM-DD calendar date (formatted at noon UTC, so no zone shifts it). */
export function dateHeading(date: string): string {
  const weekday = formatInTimeZone(`${date}T12:00:00Z`, 'UTC', { weekday: 'short' });
  const dayMonth = formatInTimeZone(`${date}T12:00:00Z`, 'UTC', { day: 'numeric', month: 'short' });
  // en-US puts the month first ("Apr 3"); the draft reads "3 Apr".
  const [month, day] = dayMonth.split(' ');
  return `${weekday} ${day ?? ''} ${month ?? ''}`.trim();
}

/** Whether the fields span more than one zone, so each time needs its zone named. */
export function needsZoneLabel(fields: PlayingField[]): boolean {
  return new Set(fields.map((field) => field.timeZone)).size > 1;
}

export function toDisplayGame(
  game: DraftGameView,
  fieldsById: Map<string, PlayingField>,
  showZone: boolean,
): DisplayGame {
  const field = fieldsById.get(game.fieldId) ?? null;
  const timeZone = field?.timeZone ?? FALLBACK_ZONE;
  const { date, time } = utcToZonedDateTime(game.startsAt, timeZone);
  const timeLabel = formatInTimeZone(game.startsAt, timeZone, {
    hour: 'numeric',
    minute: '2-digit',
    ...(showZone || !field ? { timeZoneName: 'short' as const } : {}),
  });
  return {
    game,
    field,
    timeZone,
    date,
    time,
    timeLabel,
    fieldLabel: field?.displayName ?? 'Field removed',
  };
}

/** Games grouped by local date in their field's zone; within a date by start, then field name. */
export function groupGamesByLocalDate(games: DraftGameView[], fields: PlayingField[]): DateGroup[] {
  const fieldsById = new Map(fields.map((field) => [field.id, field]));
  const showZone = needsZoneLabel(fields);
  const byDate = new Map<string, DisplayGame[]>();
  for (const game of games) {
    const display = toDisplayGame(game, fieldsById, showZone);
    const list = byDate.get(display.date) ?? [];
    list.push(display);
    byDate.set(display.date, list);
  }
  return [...byDate.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, list]) => ({
      date,
      heading: dateHeading(date),
      games: list.sort(
        (a, b) =>
          Date.parse(a.game.startsAt) - Date.parse(b.game.startsAt) ||
          a.fieldLabel.localeCompare(b.fieldLabel),
      ),
    }));
}
