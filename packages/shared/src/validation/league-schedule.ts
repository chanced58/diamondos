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

export const scheduleSettingsSchema = z
  .object({
    season: z.string().trim().min(1).max(50),
    startDate: gameDateSchema,
    endDate: gameDateSchema,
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
    datesOff: z.array(gameDateSchema),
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
  });
export type ScheduleSettings = z.infer<typeof scheduleSettingsSchema>;

export const leagueIdInputSchema = z.object({ leagueId: uuid }).strict();
export type LeagueIdInput = z.infer<typeof leagueIdInputSchema>;

export const generateScheduleInputSchema = z
  .object({ leagueId: uuid, settings: scheduleSettingsSchema })
  .strict();
export type GenerateScheduleInput = z.infer<typeof generateScheduleInputSchema>;

export const draftGameInputSchema = z
  .object({
    leagueId: uuid,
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

export const draftGameIdInputSchema = z.object({ leagueId: uuid, draftGameId: uuid }).strict();
export type DraftGameIdInput = z.infer<typeof draftGameIdInputSchema>;
