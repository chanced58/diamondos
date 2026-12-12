import { z } from 'zod';
import {
  REGISTRATION_MAX_PLAYERS,
  REGISTRATION_MAX_QUESTIONS,
  REGISTRATION_QUESTION_KINDS,
} from '../utils/registration';
import { isValidTimeZone } from '../utils/date';

/**
 * Rec-league registration: the public form submission, an admin's period and
 * question setup, and the accept / decline / paid decisions.
 */

const uuid = z.string().uuid();
const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-05-01.')
  .refine((value) => {
    const [y, m, d] = value.split('-').map(Number);
    const date = new Date(Date.UTC(y, m - 1, d));
    return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
  }, 'Enter a real date.');
const isoDateTime = z.string().datetime({ offset: true });
const name = z.string().trim().min(1).max(60);
const phone = z.string().trim().min(7).max(30);

export const registrationPlayerSchema = z.object({
  firstName: name,
  lastName: name,
  dateOfBirth: isoDate.refine(
    (value) => value <= new Date().toISOString().slice(0, 10),
    'Date of birth can’t be in the future.',
  ),
  gender: z.enum(['female', 'male']).optional(),
  periodLeagueId: uuid,
  answers: z
    .record(z.string(), z.unknown())
    .refine((a) => Object.keys(a).length <= REGISTRATION_MAX_QUESTIONS, 'Too many answers.')
    .default({}),
});
export type RegistrationPlayerInput = z.infer<typeof registrationPlayerSchema>;

export const registrationSubmissionSchema = z.object({
  periodId: uuid,
  idempotencyKey: uuid,
  parent: z.object({
    firstName: name,
    lastName: name,
    email: z.string().trim().email().max(200),
    phone,
  }),
  emergency: z.object({ name: z.string().trim().min(1).max(120), phone }),
  players: z.array(registrationPlayerSchema).min(1).max(REGISTRATION_MAX_PLAYERS),
  waiverAccepted: z.literal(true),
  /** Hex SHA-256 of the waiver text the form showed; the submit is refused when the waiver changed since. */
  waiverSha256: z.string().regex(/^[0-9a-f]{64}$/),
  /** The period's questions revision the form showed; the submit is refused when the questions changed since. */
  questionsRevision: z.number().int().min(0),
  /** Honeypot: real visitors leave it empty. */
  website: z.string().optional(),
});
export type RegistrationSubmissionInput = z.infer<typeof registrationSubmissionSchema>;

export const registrationPeriodInputSchema = z
  .object({
    periodId: uuid.optional(),
    organizationId: uuid,
    seasonName: z.string().trim().min(1).max(60),
    opensAt: isoDateTime,
    closesAt: isoDateTime,
    timeZone: z.string().trim().min(1).max(100).refine(isValidTimeZone, 'Choose a time zone from the list.'),
    ageAsOf: isoDate,
    introText: z.string().trim().max(2000).nullable(),
    waiverText: z.string().trim().min(1).max(10000),
    contactEmail: z.string().trim().email().max(200),
    contactPhone: phone.optional(),
    leagues: z.array(z.object({ leagueId: uuid, isOffered: z.boolean() })),
    expectedUpdatedAt: z.string().optional(),
  })
  .refine((v) => Date.parse(v.closesAt) > Date.parse(v.opensAt), {
    message: 'Registration must close after it opens.',
    path: ['closesAt'],
  });
export type RegistrationPeriodInput = z.infer<typeof registrationPeriodInputSchema>;

export const registrationQuestionInputSchema = z
  .object({
    id: uuid.optional(),
    label: z.string().trim().min(1).max(200),
    helpText: z.string().trim().max(300).nullable(),
    kind: z.enum(REGISTRATION_QUESTION_KINDS),
    options: z.array(z.string().trim().min(1).max(100)).max(20),
    required: z.boolean(),
    leagueIds: z.array(uuid).nullable(),
  })
  .superRefine((q, ctx) => {
    const isChoice = q.kind === 'single_choice' || q.kind === 'multi_choice';
    if (!isChoice) {
      if (q.options.length > 0) {
        ctx.addIssue({ code: 'custom', path: ['options'], message: 'Only choice questions have options.' });
      }
      return;
    }
    if (q.options.length < 2) {
      ctx.addIssue({ code: 'custom', path: ['options'], message: 'Add at least two options.' });
    }
    if (new Set(q.options).size !== q.options.length) {
      ctx.addIssue({ code: 'custom', path: ['options'], message: 'Options must be different from each other.' });
    }
  });
export type RegistrationQuestionInput = z.infer<typeof registrationQuestionInputSchema>;

const ageBound = z.number().int().min(3).max(99).nullable();

export const leagueRegistrationSettingsSchema = z
  .object({
    leagueId: uuid,
    periodId: uuid,
    ageMin: ageBound,
    ageMax: ageBound,
    feeCents: z.number().int().min(0).max(100000).nullable(),
    paymentInstructions: z.string().trim().max(1000).nullable(),
    capacity: z.number().int().min(1).max(2000).nullable(),
    /** The period league row's `updated_at` the form opened with. */
    expectedUpdatedAt: z.string().min(1),
  })
  .refine((v) => v.ageMin === null || v.ageMax === null || v.ageMin <= v.ageMax, {
    message: 'Minimum age can’t be above maximum age.',
    path: ['ageMax'],
  });
export type LeagueRegistrationSettingsInput = z.infer<typeof leagueRegistrationSettingsSchema>;

export const registrationDecisionSchema = z.object({
  registrationId: uuid,
  expectedUpdatedAt: z.string(),
  playerId: uuid.nullable().optional(),
  note: z.string().trim().max(500).optional(),
});
export type RegistrationDecisionInput = z.infer<typeof registrationDecisionSchema>;

export const registrationPaidSchema = z.object({
  registrationId: uuid,
  paid: z.boolean(),
  expectedUpdatedAt: z.string(),
});
export type RegistrationPaidInput = z.infer<typeof registrationPaidSchema>;
