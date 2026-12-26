/** @jest-environment jsdom */
import type { ComponentProps } from 'react';
import { render, screen } from '@testing-library/react';
import { OrganizationHomeSections } from '../OrganizationHomeSections';

type Data = ComponentProps<typeof OrganizationHomeSections>['data'];

const data = (overrides: Partial<Data> = {}): Data => ({
  layout: { main: ['register', 'announcements', 'leagues', 'sponsors'], side: [] },
  leagues: [{ id: 'l1', name: 'Adult', slug: 'adult', logoUrl: null, currentSeason: null, visibility: 'public', teams: null }],
  announcements: { display: 'constant', items: [{ id: 'a1', title: 'Tryouts', body: '', imageUrl: 'https://cdn.test/a.png', linkUrl: null }] },
  sponsorAds: { display: 'constant', items: [{ id: 's1', sponsorName: 'Acme', imageUrl: 'https://cdn.test/s.png', linkUrl: null }] },
  registerSeasonName: 'Spring 2027',
  ...overrides,
});
const show = (overrides?: Partial<Data>) => render(<OrganizationHomeSections data={data(overrides)} registerHref="/o/metro/register" />);
const headings = (root: Element) => Array.from(root.querySelectorAll('h2')).map((heading) => heading.textContent);

describe('OrganizationHomeSections', () => {
  it('should draw one column in the original order by default, with no narrow styles', () => {
    const { container } = show();
    expect(container.firstElementChild?.getAttribute('href')).toBe('/o/metro/register');
    expect(headings(container)).toEqual(['Announcements', 'Leagues', 'Our sponsors']);
    expect(container.innerHTML).not.toContain('lg:');
  });

  it('should put each section in its column, in order, with narrow side sections', () => {
    const { container } = show({ layout: { main: ['leagues', 'announcements', 'register'], side: ['sponsors'] } });
    const [main, side] = Array.from(container.firstElementChild!.children);
    expect(headings(main)).toEqual(['Leagues', 'Announcements']);
    expect(main.innerHTML).not.toContain('lg:');
    expect(headings(side)).toEqual(['Our sponsors']);
    expect(side.innerHTML).toContain('lg:grid-cols-1');
  });

  it('should give the main column the full width when nothing in the side column shows', () => {
    const { container } = show({ layout: { main: ['leagues', 'announcements', 'register'], side: ['sponsors'] }, sponsorAds: null });
    expect(container.innerHTML).not.toContain('lg:');
    expect(headings(container)).toEqual(['Leagues', 'Announcements']);
  });

  it('should give the side column the full width when nothing in the main column shows', () => {
    const { container } = show({ layout: { main: ['register'], side: ['sponsors', 'leagues', 'announcements'] }, registerSeasonName: null });
    expect(container.innerHTML).not.toContain('lg:');
    expect(headings(container)).toEqual(['Our sponsors', 'Leagues', 'Announcements']);
  });

  it('should still show the Leagues section when there is no league', () => {
    show({ leagues: [], announcements: null, sponsorAds: null, registerSeasonName: null });
    expect(screen.getByText('No leagues to show yet.')).toBeTruthy();
  });
});
