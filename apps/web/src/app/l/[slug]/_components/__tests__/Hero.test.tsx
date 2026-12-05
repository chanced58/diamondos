/** @jest-environment jsdom */
import { render, screen } from '@testing-library/react';
import { Hero } from '../Hero';

const theme = { bannerUrl: null, heroTitle: '', heroTagline: '' };

function renderHero(teams: number, games: number) {
  render(
    <Hero
      name="Metro League"
      logoUrl={null}
      theme={theme}
      counters={{ teams, games, season: '2027' }}
      seasons={[{ season: '2027', imported: false, current: true }]}
      activeSeason="2027"
      slug="metro"
      updatedAt={null}
    />,
  );
}

describe('Hero', () => {
  it('should say "1 game" and "1 team" in the singular', () => {
    renderHero(1, 1);
    expect(screen.getByText('game', { exact: false }).textContent).toBe('1 game');
    expect(screen.getByText('team', { exact: false }).textContent).toBe('1 team');
  });

  it('should pluralise counts other than one', () => {
    renderHero(4, 0);
    expect(screen.getByText('games', { exact: false }).textContent).toBe('0 games');
    expect(screen.getByText('teams', { exact: false }).textContent).toBe('4 teams');
  });

  it('should show the season select instead of pills', () => {
    render(
      <Hero
        name="Metro League"
        logoUrl={null}
        theme={theme}
        counters={{ teams: 2, games: 3, season: '2027' }}
        seasons={[
          { season: '2027', imported: false, current: true },
          { season: '2026', imported: false, current: false },
        ]}
        activeSeason="2027"
        slug="metro"
        updatedAt={null}
      />,
    );
    expect(screen.getByLabelText('Season')).toBeTruthy();
    expect(screen.queryByRole('link', { name: '2026' })).toBeNull();
  });

  it('should show a dash when the game count is unknown', () => {
    render(
      <Hero
        name="Metro League"
        logoUrl={null}
        theme={theme}
        counters={{ teams: 4, games: null, season: 'Summer 2009' }}
        seasons={[{ season: 'Summer 2009', imported: true, current: false }]}
        activeSeason="Summer 2009"
        slug="metro"
        updatedAt={null}
      />,
    );
    expect(screen.getByText('games', { exact: false }).textContent).toBe('— games');
  });
});
