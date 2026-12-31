/** @jest-environment jsdom */
import { render, screen } from '@testing-library/react';
import { LeagueFooter } from '../LeagueFooter';

describe('LeagueFooter', () => {
  it('identifies the platform on public league pages', () => {
    render(<LeagueFooter slug="metro" statsHref="/l/metro/stats" hasHistory={false} />);
    expect(screen.getByRole('link', { name: 'Powered by InningLink' }).getAttribute('href')).toBe('/');
  });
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

  it('links the organization home first when the league belongs to a real organization', () => {
    render(
      <LeagueFooter
        slug="metro"
        statsHref="/l/metro/stats"
        hasHistory={false}
        organization={{ name: 'Metro Youth Baseball', slug: 'metro' }}
      />,
    );
    const links = screen.getAllByRole('link');
    expect(links[0].textContent).toBe('Part of Metro Youth Baseball →');
    expect(links[0].getAttribute('href')).toBe('/o/metro');
  });

  it('shows no organization link without one', () => {
    render(<LeagueFooter slug="metro" statsHref="/l/metro/stats" hasHistory={false} organization={null} />);
    expect(screen.queryByText(/Part of/)).toBeNull();
  });
});

