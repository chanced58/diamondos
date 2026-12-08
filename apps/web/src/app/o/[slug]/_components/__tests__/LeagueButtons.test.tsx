/** @jest-environment jsdom */
import { render, screen } from '@testing-library/react';
import { LeagueButtons } from '../LeagueButtons';

describe('LeagueButtons', () => {
  it('should link each league home with its name and season', () => {
    render(
      <LeagueButtons
        leagues={[
          { id: 'a', name: 'Adult League', slug: 'adult', logoUrl: null, currentSeason: 'Spring 2027' },
          { id: 'b', name: 'Senior League', slug: 'senior', logoUrl: null, currentSeason: null },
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
});
