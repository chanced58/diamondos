import { z } from 'zod';
import { HANDLE_REGEX } from '../types/player-profile';

/**
 * A player's recruiting profile (`/players/me` on the web, More → My Profile in
 * the app): the inputs of `lib/services/player-profile` and what its
 * `/api/m/v1/players/:userId/{profile,career-stats}` routes answer.
 */

export const CANNOT_EDIT_PROFILE_MESSAGE = "You can't edit this profile.";
export const HANDLE_RULE_MESSAGE =
  'Handle must be 3–32 characters using lowercase letters, numbers, hyphen, or underscore.';

const SMALLINT_MAX = 32767;

/** Lower-cased, so ids and storage folders always read as Postgres prints them. */
const playerUserId = z.string().trim().toLowerCase().uuid(CANNOT_EDIT_PROFILE_MESSAGE);

const text = z.string().trim().transform((value) => value || null).nullable();

const list = z.array(z.string()).transform((items) => items.map((item) => item.trim()).filter(Boolean));

function wholeNumber(message: string, min = 0, max = SMALLINT_MAX) {
  return z
    .number({ invalid_type_error: message })
    .int(message)
    .min(min, message)
    .max(max, message)
    .nullable();
}

/** `max` is the largest value the column holds at its two decimals. */
function decimal(message: string, max: number) {
  return z.number({ invalid_type_error: message }).min(0, message).max(max, message).nullable();
}

const fields = {
  handle: z.string().trim().toLowerCase().regex(HANDLE_REGEX, HANDLE_RULE_MESSAGE),
  headline: text,
  bio: text,
  heightInches: wholeNumber('Enter height as a whole number of inches.'),
  weightLbs: wholeNumber('Enter weight as a whole number of pounds.'),
  gpa: decimal('GPA runs 0–5.', 5),
  satScore: wholeNumber('SAT scores run 400–1600.', 400, 1600),
  actScore: wholeNumber('ACT scores run 1–36.', 1, 36),
  targetMajors: list,
  sixtyYardDashSeconds: decimal('Enter the 60-yard time in seconds, like 6.9.', 99.99),
  exitVelocityMph: wholeNumber('Enter exit velo as a whole number of mph.'),
  pitchVelocityMph: wholeNumber('Enter pitch velo as a whole number of mph.'),
  popTimeSeconds: decimal('Enter pop time in seconds, like 1.95.', 9.99),
  achievements: list,
};

/** The profile's typed details. A field left out is not changed; null clears it. */
export const playerProfileFieldsSchema = z.object(fields).partial();
export type PlayerProfileFields = z.infer<typeof playerProfileFieldsSchema>;

export const playerProfileQuerySchema = z.object({ playerUserId });

export const updatePlayerProfileSchema = playerProfileFieldsSchema.extend({
  playerUserId,
  /** The `updatedAt` the editor opened; the save is refused when the profile changed since. */
  expectedUpdatedAt: z.string().min(1).optional(),
});

/** The handle is normalized by the service, as the web's create form always was. */
export const createPlayerProfileSchema = z.object({ playerUserId, handle: z.string() });

export const setProfileVisibilitySchema = z.object({ playerUserId, isPublic: z.boolean() });

// ------------------------------------------------------------------ responses

const nullableNumber = z.number().nullish();

const profileSchema = z.object({
  userId: z.string(),
  handle: z.string(),
  isPublic: z.boolean(),
  visibility: z.enum(['public', 'unlisted', 'private']).optional(),
  headline: z.string().nullish(),
  bio: z.string().nullish(),
  profilePhotoUrl: z.string().nullish(),
  heightInches: nullableNumber,
  weightLbs: nullableNumber,
  gpa: nullableNumber,
  satScore: nullableNumber,
  actScore: nullableNumber,
  targetMajors: z.array(z.string()),
  sixtyYardDashSeconds: nullableNumber,
  exitVelocityMph: nullableNumber,
  pitchVelocityMph: nullableNumber,
  popTimeSeconds: nullableNumber,
  achievements: z.array(z.string()),
  updatedAt: z.string(),
});
export type PlayerProfileDetails = z.infer<typeof profileSchema>;

export const playerProfileResponseSchema = z.object({
  /** Null until the player has one. */
  profile: profileSchema.nullable(),
  highlights: z.array(z.object({ id: z.string(), title: z.string(), url: z.string() })),
  photos: z.array(z.object({ id: z.string(), url: z.string(), caption: z.string().nullable() })),
  pro: z.object({ isPro: z.boolean(), label: z.string(), note: z.string().nullable() }),
  firstName: z.string(),
  lastName: z.string(),
  /** Offered when creating a profile. */
  suggestedHandle: z.string(),
  /** The shareable address, whatever the visibility; null when the server has no public address set. */
  publicUrl: z.string().nullable(),
  /** The last editor when it wasn't the player. */
  lastEditedBy: z.object({ name: z.string(), at: z.string() }).nullable(),
});
export type PlayerProfileResponse = z.infer<typeof playerProfileResponseSchema>;

/** One stat, already formatted: a rate with no at-bats is NaN, which JSON can't carry. */
const statCellSchema = z.object({ label: z.string(), value: z.string() });
export type StatCell = z.infer<typeof statCellSchema>;

const statLine = {
  batting: z.array(statCellSchema).nullable(),
  pitching: z.array(statCellSchema).nullable(),
};
const titledLineSchema = z.object({ key: z.string(), title: z.string(), subtitle: z.string(), ...statLine });
export type CareerStatsLine = z.infer<typeof titledLineSchema>;

export const careerStatsResponseSchema = z.object({
  /** Null when no scored game has the player in it. */
  career: z.object(statLine).nullable(),
  seasons: z.array(titledLineSchema),
  imported: z.array(titledLineSchema),
});
export type CareerStatsResponse = z.infer<typeof careerStatsResponseSchema>;
