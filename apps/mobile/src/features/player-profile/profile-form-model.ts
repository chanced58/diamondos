import { playerProfileFieldsSchema, type PlayerProfileDetails, type PlayerProfileFields } from '@baseball/shared';

/** The profile form as typed; `toProfileFields` turns it into the shared contract the server checks too. */
export interface ProfileFormValues {
  handle: string;
  headline: string;
  bio: string;
  heightInches: string;
  weightLbs: string;
  gpa: string;
  satScore: string;
  actScore: string;
  /** One per line. */
  targetMajors: string;
  sixtyYardDashSeconds: string;
  exitVelocityMph: string;
  pitchVelocityMph: string;
  popTimeSeconds: string;
  /** One per line. */
  achievements: string;
}

const typed = (value: number | null | undefined) => (value == null ? '' : String(value));

export function formFromProfile(profile: PlayerProfileDetails): ProfileFormValues {
  return {
    handle: profile.handle,
    headline: profile.headline ?? '',
    bio: profile.bio ?? '',
    heightInches: typed(profile.heightInches),
    weightLbs: typed(profile.weightLbs),
    gpa: typed(profile.gpa),
    satScore: typed(profile.satScore),
    actScore: typed(profile.actScore),
    targetMajors: profile.targetMajors.join('\n'),
    sixtyYardDashSeconds: typed(profile.sixtyYardDashSeconds),
    exitVelocityMph: typed(profile.exitVelocityMph),
    pitchVelocityMph: typed(profile.pitchVelocityMph),
    popTimeSeconds: typed(profile.popTimeSeconds),
    achievements: profile.achievements.join('\n'),
  };
}

/** Null when blank, NaN (refused by the schema with the field's message) when not a number. */
function wholeNumber(text: string): number | null {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  return /^\d+$/.test(trimmed) ? Number(trimmed) : Number.NaN;
}

/** As `wholeNumber`, with decimals. A comma counts as the point: some phones' decimal pads have only that. */
function decimalNumber(text: string): number | null {
  const trimmed = text.trim().replace(',', '.');
  if (trimmed === '') return null;
  return /^(\d+\.?\d*|\.\d+)$/.test(trimmed) ? Number(trimmed) : Number.NaN;
}

/** The form as the shared contract, or the first problem with it. */
export function toProfileFields(values: ProfileFormValues): { fields: PlayerProfileFields } | { error: string } {
  const parsed = playerProfileFieldsSchema.safeParse({
    handle: values.handle,
    headline: values.headline,
    bio: values.bio,
    heightInches: wholeNumber(values.heightInches),
    weightLbs: wholeNumber(values.weightLbs),
    gpa: decimalNumber(values.gpa),
    satScore: wholeNumber(values.satScore),
    actScore: wholeNumber(values.actScore),
    targetMajors: values.targetMajors.split('\n'),
    sixtyYardDashSeconds: decimalNumber(values.sixtyYardDashSeconds),
    exitVelocityMph: wholeNumber(values.exitVelocityMph),
    pitchVelocityMph: wholeNumber(values.pitchVelocityMph),
    popTimeSeconds: decimalNumber(values.popTimeSeconds),
    achievements: values.achievements.split('\n'),
  });
  return parsed.success ? { fields: parsed.data } : { error: parsed.error.issues[0]?.message ?? 'Check the form.' };
}

const FIELD_LABELS: Record<keyof ProfileFormValues, string> = {
  handle: 'Handle',
  headline: 'Headline',
  bio: 'Bio',
  heightInches: 'Height',
  weightLbs: 'Weight',
  gpa: 'GPA',
  satScore: 'SAT',
  actScore: 'ACT',
  targetMajors: 'Target majors',
  sixtyYardDashSeconds: '60-yard',
  exitVelocityMph: 'Exit velo',
  pitchVelocityMph: 'Pitch velo',
  popTimeSeconds: 'Pop time',
  achievements: 'Achievements',
};

/**
 * Brings a draft up to the latest saved profile: fields edited here keep what was typed, the
 * rest take the latest. `overlapping` names the fields both sides changed, to different values.
 */
export function mergeDraft(
  opened: ProfileFormValues,
  draft: ProfileFormValues,
  latest: ProfileFormValues,
): { values: ProfileFormValues; overlapping: string[] } {
  const values = { ...latest };
  const overlapping: string[] = [];
  for (const key of Object.keys(FIELD_LABELS) as Array<keyof ProfileFormValues>) {
    if (draft[key] === opened[key]) continue;
    values[key] = draft[key];
    if (latest[key] !== opened[key] && latest[key] !== draft[key]) overlapping.push(FIELD_LABELS[key]);
  }
  return { values, overlapping };
}
