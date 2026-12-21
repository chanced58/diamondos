/** @jest-environment jsdom */
import { render, screen } from '@testing-library/react';
import type { OrganizationOverview } from '@baseball/shared';
import { OrganizationOverviewClient } from '../OrganizationOverviewClient';

jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }) }));
jest.mock('../actions', () => ({}));
jest.mock('@/lib/league-admin/active-league-actions', () => ({}));
jest.mock('@/components/fields/FieldList', () => ({ FieldList: () => null }));

const show = (showBilling: boolean, autoCreated: boolean) =>
  render(
    <OrganizationOverviewClient
      overview={
        {
          organization: { id: 'o1', name: 'Boise', slug: 'boise', stateCode: null, logoUrl: null, autoCreated },
          leagues: [],
          admins: [],
        } as unknown as OrganizationOverview
      }
      fieldsLeagueId={null}
      fields={[]}
      showBilling={showBilling}
    />,
  );

describe('OrganizationOverviewClient billing link', () => {
  it.each([true, false])('should link Billing while it is open (one-league organization: %s)', (autoCreated) => {
    show(true, autoCreated);
    expect(screen.getByRole('link', { name: 'Billing' }).getAttribute('href')).toBe('/organization/boise/billing');
    expect(screen.queryByRole('link', { name: 'Home page' }) === null).toBe(autoCreated);
  });

  it('should leave it out while it is closed', () => {
    show(false, false);
    expect(screen.queryByRole('link', { name: 'Billing' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Home page' })).toBeTruthy();
  });
});
