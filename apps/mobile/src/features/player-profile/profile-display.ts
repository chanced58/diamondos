import type { PlayerProfileDetails } from '@baseball/shared';

const INCHES_PER_FOOT = 12;

export function formatHeight(inches: number): string {
  return `${Math.floor(inches / INCHES_PER_FOOT)}'${inches % INCHES_PER_FOOT}"`;
}

export interface ProfileFact {
  label: string;
  value: string;
}

function facts(entries: Array<[label: string, value: number | null | undefined, format: (value: number) => string]>): ProfileFact[] {
  return entries.flatMap(([label, value, format]) => (value == null ? [] : [{ label, value: format(value) }]));
}

export function measurableFacts(profile: PlayerProfileDetails): ProfileFact[] {
  return facts([
    ['Height', profile.heightInches, formatHeight],
    ['Weight', profile.weightLbs, (v) => `${v} lb`],
    ['60-yard', profile.sixtyYardDashSeconds, (v) => `${v} s`],
    ['Exit velo', profile.exitVelocityMph, (v) => `${v} mph`],
    ['Pitch velo', profile.pitchVelocityMph, (v) => `${v} mph`],
    ['Pop time', profile.popTimeSeconds, (v) => `${v} s`],
  ]);
}

export function academicFacts(profile: PlayerProfileDetails): ProfileFact[] {
  return facts([
    ['GPA', profile.gpa, (v) => v.toFixed(2)],
    ['SAT', profile.satScore, String],
    ['ACT', profile.actScore, String],
  ]);
}

export interface VisibilityState {
  message: string;
  /** What the button does; null when publishing needs Player Pro. */
  action: 'publish' | 'make_private' | null;
  /** Whether the link opens for other people. */
  canShare: boolean;
}

/** The public page needs both a shared visibility and Player Pro, so a profile can be public and still not open. */
export function visibilityState(profile: Pick<PlayerProfileDetails, 'visibility' | 'isPublic'>, isPro: boolean): VisibilityState {
  const visibility = profile.visibility ?? (profile.isPublic ? 'public' : 'private');
  if (visibility === 'private') {
    return isPro
      ? { message: 'Your profile is private.', action: 'publish', canShare: false }
      : { message: 'Your profile is private. Publishing it needs Player Pro.', action: null, canShare: false };
  }
  if (!isPro) {
    return { message: `Your profile is set to ${visibility}, but its page doesn't open without Player Pro.`, action: 'make_private', canShare: false };
  }
  const message =
    visibility === 'unlisted'
      ? 'Your profile is unlisted. Only people with the link can view it.'
      : 'Your profile is public. Anyone with the link can view it.';
  return { message, action: 'make_private', canShare: true };
}
