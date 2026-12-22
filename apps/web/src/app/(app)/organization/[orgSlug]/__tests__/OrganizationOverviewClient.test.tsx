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

  it('should render the header as it was before Billing while it is closed', () => {
    const headerOf = (autoCreated: boolean) => {
      const { unmount } = show(false, autoCreated);
      const html = screen.getByRole('heading', { level: 1 }).parentElement?.innerHTML;
      unmount();
      return html;
    };
    const title = '<h1 class="text-2xl font-bold text-gray-900">Boise</h1>';
    expect(headerOf(true)).toBe(title);
    expect(headerOf(false)).toBe(
      `${title}<div class="flex flex-wrap gap-4 text-sm font-semibold">` +
        '<a class="text-brand-700 hover:underline" href="/organization/boise/home">Home page</a>' +
        '<a class="text-brand-700 hover:underline" href="/organization/boise/home/announcements">Announcements &amp; sponsors</a>' +
        '<a href="/o/boise" class="text-brand-700 hover:underline">View public page →</a></div>',
    );
  });
});
