import { z } from 'zod';
import { gameDateSchema, gameTimeSchema } from './league-games';

/** Contracts for the league schedule builder: settings, generation and draft games. */

const uuid = z.string().uuid();
const dayOfWeek = z.number().int().min(0).max(6);
const MAX_SPAN_DAYS = 366;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

function daysBetween(start: string, end: string): number {
  return (Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / MS_PER_DAY;
}

/** True for a YYYY-MM-DD that is a real calendar day (no 2027-02-30, no month 13). */
function isCalendarDate(value: string): boolean {
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

/** A schedule date: YYYY-MM-DD that exists. Only the schedule schemas use it. */
const scheduleDateSchema = gameDateSchema.refine(isCalendarDate, 'That date does not exist.');

const fieldWindowSchema = z
  .object({ day: dayOfWeek, opens: gameTimeSchema, closes: gameTimeSchema })
  .strict()
  .refine((window) => window.closes > window.opens, {
    message: 'A window must close after it opens.',
    path: ['closes'],
  });

const matchupsSchema = z.discriminatedUnion('mode', [
  z
    .object({
      mode: z.literal('balanced'),
      gamesPerOpponent: z.number().int().min(1).max(10),
    })
    .strict(),
  z
    .object({
      mode: z.literal('division_weighted'),
      sameDivision: z.number().int().min(1).max(10),
      otherDivision: z.number().int().min(0).max(10),
    })
    .strict(),
]);

type FieldHours = { fieldId: string; windows: { day: number; opens: string; closes: string }[] };

/** One issue per window that overlaps an earlier window of the same field on the same day. */
function addOverlappingWindowIssues(fields: FieldHours[], ctx: z.RefinementCtx): void {
  const seen = new Map<string, { opens: string; closes: string }[]>();
  fields.forEach((field, fieldIndex) => {
    field.windows.forEach((window, windowIndex) => {
      const key = `${field.fieldId}|${window.day}`;
      const earlier = seen.get(key) ?? [];
      if (earlier.some((other) => window.opens < other.closes && other.opens < window.closes)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['fields', fieldIndex, 'windows', windowIndex],
          message: 'Windows for one field on the same day cannot overlap.',
        });
      }
      seen.set(key, [...earlier, window]);
    });
  });
}

export const scheduleSettingsSchema = z
  .object({
    season: z.string().trim().min(1).max(50),
    startDate: scheduleDateSchema,
    endDate: scheduleDateSchema,
    daysPlayed: z
      .array(dayOfWeek)
      .min(1)
      .refine((days) => new Set(days).size === days.length, 'Days must be unique.'),
    fields: z
      .array(
        z
          .object({ fieldId: uuid, windows: z.array(fieldWindowSchema).min(1) })
          .strict(),
      )
      .min(1),
    gameLengthMinutes: z.number().int().min(30).max(480),
    datesOff: z.array(scheduleDateSchema),
    matchups: matchupsSchema,
    allowDoubleheaders: z.boolean(),
    maxGamesPerWeek: z.number().int().min(1).max(14).nullable(),
  })
  .strict()
  .superRefine((settings, ctx) => {
    const span = daysBetween(settings.startDate, settings.endDate);
    if (span < 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['endDate'],
        message: 'The end date cannot be before the start date.',
      });
    } else if (span > MAX_SPAN_DAYS) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['endDate'],
        message: 'A schedule can span at most 366 days.',
      });
    }
    addOverlappingWindowIssues(settings.fields, ctx);
  });
export type ScheduleSettings = z.infer<typeof scheduleSettingsSchema>;

export const leagueIdInputSchema = z.object({ leagueId: uuid }).strict();
export type LeagueIdInput = z.infer<typeof leagueIdInputSchema>;

/**
 * Publish and discard of the open draft. `draftId` and `revision` (the draft's
 * `league_schedule_drafts.revision` as the builder loaded it, bumped by every
 * write to the draft) name the draft the admin reviewed; the database refuses
 * when the open draft is another one or has changed since. Both optional, so
 * older callers still work.
 */
export const draftActionInputSchema = z
  .object({
    leagueId: uuid,
    draftId: uuid.optional(),
    revision: z.number().int().nonnegative().optional(),
  })
  .strict();
export type DraftActionInput = z.infer<typeof draftActionInputSchema>;

export const generateScheduleInputSchema = z
  .object({ leagueId: uuid, settings: scheduleSettingsSchema })
  .strict();
export type GenerateScheduleInput = z.infer<typeof generateScheduleInputSchema>;

/**
 * A hand-placed draft game. `draftId` (optional, so older callers still work)
 * is the draft the builder showed; the service refuses when another draft is
 * open now.
 */
export const draftGameInputSchema = z
  .object({
    leagueId: uuid,
    draftId: uuid.optional(),
    draftGameId: uuid.optional(),
    homeTeamId: uuid,
    awayTeamId: uuid,
    fieldId: uuid,
    date: gameDateSchema,
    time: gameTimeSchema,
    durationMinutes: z.number().int().min(30).max(480),
  })
  .strict()
  .refine((input) => input.homeTeamId !== input.awayTeamId, {
    message: 'A team cannot play itself.',
    path: ['awayTeamId'],
  });
export type DraftGameInput = z.infer<typeof draftGameInputSchema>;

export const draftGameIdInputSchema = z
  .object({ leagueId: uuid, draftId: uuid.optional(), draftGameId: uuid })
  .strict();
export type DraftGameIdInput = z.infer<typeof draftGameIdInputSchema>;
