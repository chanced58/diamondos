import type { RegistrationPeriodView } from '@/lib/services/registration/registration-periods';
import type { RegistrationRow } from '@/lib/services/registration/registration-review';

/** Labels shared by the registration admin pages (server) and their client components. */

export const PERIOD_STATUS_LABEL: Record<RegistrationPeriodView['status'], string> = {
  draft: 'Draft',
  published: 'Published',
  archived: 'Closed',
};

export const REGISTRATION_STATUS_LABEL: Record<RegistrationRow['status'], string> = {
  pending: 'Pending',
  accepted: 'Accepted',
  rejected: 'Rejected',
  withdrawn: 'Withdrawn',
};

/** A league's registration ages as a short phrase: "ages 8–10", "any age". */
export function ageRangeLabel(ageMin: number | null, ageMax: number | null): string {
  if (ageMin === null && ageMax === null) return 'any age';
  if (ageMin === null) return `ages up to ${ageMax}`;
  if (ageMax === null) return `ages ${ageMin} and up`;
  return ageMin === ageMax ? `age ${ageMin}` : `ages ${ageMin}–${ageMax}`;
}
