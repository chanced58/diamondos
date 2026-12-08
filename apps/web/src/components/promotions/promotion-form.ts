import type { SaveLeagueAnnouncementInput, SaveLeagueSponsorAdInput } from '@baseball/shared';

/** An announcement form's fields; the manager adds the owner's id. */
export type AnnouncementFields = Omit<SaveLeagueAnnouncementInput, 'leagueId'> & { showOnLeagueHomes?: boolean };
/** A sponsor ad form's fields; the manager adds the owner's id. */
export type SponsorAdFields = Omit<SaveLeagueSponsorAdInput, 'leagueId'> & { showOnLeagueHomes?: boolean };

/**
 * The zone a promotion form saves its dates in: the zone they were entered in
 * while they are untouched (so editing from elsewhere never shifts a sponsor's
 * term), else the editor's browser zone.
 */
export function formTimeZone(
  initialDates: { startsOn: string | null; endsOn: string | null } | null,
  currentDates: { startsOn: string | null; endsOn: string | null },
  storedZone: string | null,
): string {
  const untouched =
    initialDates !== null &&
    storedZone !== null &&
    initialDates.startsOn === currentDates.startsOn &&
    initialDates.endsOn === currentDates.endsOn;
  return untouched ? storedZone : browserTimeZone();
}

export function browserTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/** An empty date input reads as no date. */
export function dateOrNull(value: string): string | null {
  return value.trim() === '' ? null : value;
}

export const INPUT_CLASS = 'block w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm';
export const LABEL_CLASS = 'mb-1 block text-xs font-medium text-gray-500';
