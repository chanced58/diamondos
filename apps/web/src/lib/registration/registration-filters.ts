import type { RegistrationRow } from '@/lib/services/registration/registration-review';

/**
 * The review queue's filters, shared by the queue and its CSV export so the
 * file holds exactly the rows on screen. Pure: no I/O.
 */

export const REGISTRATION_STATUS_FILTERS = ['all', 'pending', 'accepted', 'rejected', 'withdrawn'] as const;
export const REGISTRATION_PAID_FILTERS = ['all', 'paid', 'unpaid'] as const;
export const REGISTRATION_WAITLIST_FILTERS = ['all', 'waitlisted', 'not_waitlisted'] as const;

export interface RegistrationFilters {
  status: (typeof REGISTRATION_STATUS_FILTERS)[number];
  paid: (typeof REGISTRATION_PAID_FILTERS)[number];
  waitlisted: (typeof REGISTRATION_WAITLIST_FILTERS)[number];
}

export const ALL_REGISTRATIONS: RegistrationFilters = { status: 'all', paid: 'all', waitlisted: 'all' };

function pick<T extends string>(allowed: readonly T[], value: string | null | undefined): T {
  return allowed.find((option) => option === value) ?? allowed[0];
}

/** Reads the filters from query parameters; anything unknown means "all". */
export function parseRegistrationFilters(params: { get(name: string): string | null }): RegistrationFilters {
  return {
    status: pick(REGISTRATION_STATUS_FILTERS, params.get('status')),
    paid: pick(REGISTRATION_PAID_FILTERS, params.get('paid')),
    waitlisted: pick(REGISTRATION_WAITLIST_FILTERS, params.get('waitlisted')),
  };
}

export function filterRegistrations(rows: RegistrationRow[], filters: RegistrationFilters): RegistrationRow[] {
  return rows.filter(
    (row) =>
      (filters.status === 'all' || row.status === filters.status) &&
      (filters.paid === 'all' || row.paid === (filters.paid === 'paid')) &&
      (filters.waitlisted === 'all' || row.waitlisted === (filters.waitlisted === 'waitlisted')),
  );
}

/** The export link for one league and period, carrying the filters that aren't "all". */
export function registrationExportHref(leagueId: string, periodId: string, filters: RegistrationFilters): string {
  const params = new URLSearchParams({ leagueId, periodId });
  if (filters.status !== 'all') params.set('status', filters.status);
  if (filters.paid !== 'all') params.set('paid', filters.paid);
  if (filters.waitlisted !== 'all') params.set('waitlisted', filters.waitlisted);
  return `/league/admin/registration/export?${params.toString()}`;
}
