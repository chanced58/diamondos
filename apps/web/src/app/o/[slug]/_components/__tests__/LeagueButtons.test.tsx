/** @jest-environment jsdom */
import { render, screen } from '@testing-library/react';
import { LeagueButtons } from '../LeagueButtons';

describe('LeagueButtons', () => {
  it('should link each league home with its name and season', () => {
    render(
      <LeagueButtons
        leagues={[
          { id: 'a', name: 'Adult League', slug: 'adult', logoUrl: null, currentSeason: 'Spring 2027', visibility: 'public', teams: null },
          { id: 'b', name: 'Senior League', slug: 'senior', logoUrl: null, currentSeason: null, visibility: 'public', teams: null },
        ]}
      />,
    );
    const adult = screen.getByRole('link', { name: /Adult League/ });
    expect(adult.getAttribute('href')).toBe('/l/adult');
    expect(adult.textContent).toContain('Spring 2027');
    expect(screen.getByRole('link', { name: /Senior League/ }).getAttribute('href')).toBe('/l/senior');
  });

  it('should say so when no league can be shown', () => {
    render(<LeagueButtons leagues={[]} />);
    expect(screen.getByText('No leagues to show yet.')).toBeTruthy();
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('should list a league\'s teams in a disclosure outside the league link', () => {
    render(
      <LeagueButtons
        leagues={[
          {
            id: 'a',
            name: 'Adult League',
            slug: 'adult',
            logoUrl: null,
            currentSeason: null,
            visibility: 'public',
            teams: [
              { id: 't1', name: 'Hawks' },
              { id: 't2', name: 'Owls' },
            ],
          },
        ]}
      />,
    );
    const summary = screen.getByText('Teams (2)');
    expect(summary.closest('a')).toBeNull();
    expect(screen.getByRole('link', { name: 'Hawks' }).getAttribute('href')).toBe('/l/adult/team/t1');
    expect(screen.getByRole('link', { name: 'Owls' }).getAttribute('href')).toBe('/l/adult/team/t2');
  });

  it('should show no disclosure when teams are hidden or empty', () => {
    const base = { name: 'L', logoUrl: null, currentSeason: null, visibility: 'signed_in' };
    render(
      <LeagueButtons
        leagues={[
          { ...base, id: 'a', slug: 'a', teams: null },
          { ...base, id: 'b', slug: 'b', teams: [] },
        ]}
      />,
    );
    expect(screen.queryByText(/Teams \(/)).toBeNull();
  });
});
