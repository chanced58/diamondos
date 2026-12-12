import type { RegistrationRow } from '@/lib/services/registration/registration-review';
import {
  ALL_REGISTRATIONS,
  filterRegistrations,
  parseRegistrationFilters,
  registrationExportHref,
} from '../registration-filters';

const row = (id: string, over: Partial<RegistrationRow>): RegistrationRow =>
  ({ id, status: 'pending', paid: false, waitlisted: false, ...over }) as RegistrationRow;

const rows = [
  row('a', {}),
  row('b', { paid: true }),
  row('c', { status: 'accepted', waitlisted: true }),
];

describe('registration filters', () => {
  it('should keep every row with no filter', () => {
    expect(filterRegistrations(rows, ALL_REGISTRATIONS).map((r) => r.id)).toEqual(['a', 'b', 'c']);
  });

  it('should combine status, paid and waitlisted', () => {
    expect(filterRegistrations(rows, { status: 'pending', paid: 'unpaid', waitlisted: 'all' }).map((r) => r.id)).toEqual(['a']);
    expect(filterRegistrations(rows, { status: 'all', paid: 'all', waitlisted: 'waitlisted' }).map((r) => r.id)).toEqual(['c']);
    expect(filterRegistrations(rows, { status: 'all', paid: 'paid', waitlisted: 'not_waitlisted' }).map((r) => r.id)).toEqual(['b']);
  });

  it('should read unknown query values as all', () => {
    expect(parseRegistrationFilters(new URLSearchParams('status=bogus&paid=paid'))).toEqual({
      status: 'all',
      paid: 'paid',
      waitlisted: 'all',
    });
  });

  it('should put only the filters that narrow the list in the export link', () => {
    expect(registrationExportHref('L', 'P', { status: 'all', paid: 'unpaid', waitlisted: 'all' })).toBe(
      '/league/admin/registration/export?leagueId=L&periodId=P&paid=unpaid',
    );
  });
});
