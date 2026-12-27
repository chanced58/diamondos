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
