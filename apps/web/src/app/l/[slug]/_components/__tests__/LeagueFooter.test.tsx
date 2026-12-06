/** @jest-environment jsdom */
import { render, screen } from '@testing-library/react';
import { LeagueFooter } from '../LeagueFooter';

describe('LeagueFooter', () => {
  it('links League history when the league has imported history', () => {
    render(<LeagueFooter slug="metro" statsHref="/l/metro/stats" hasHistory />);
    expect(screen.getByRole('link', { name: 'League stats' }).getAttribute('href')).toBe('/l/metro/stats');
    expect(screen.getByRole('link', { name: 'League history' }).getAttribute('href')).toBe('/l/metro/history');
  });

  it('shows only League stats without imported history', () => {
    render(<LeagueFooter slug="metro" statsHref="/l/metro/stats" hasHistory={false} />);
    expect(screen.getByRole('link', { name: 'League stats' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'League history' })).toBeNull();
  });
});
