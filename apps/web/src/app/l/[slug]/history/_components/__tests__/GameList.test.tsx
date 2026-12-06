/** @jest-environment jsdom */
import { render, screen, within } from '@testing-library/react';
import type { HistoryGame } from '@/lib/league-home/history';
import { GameList } from '../GameList';

function game(extra: Partial<HistoryGame> = {}): HistoryGame {
  return {
    id: 'g1',
    gameDate: '2009-08-12',
    gameTime: '19:00',
    location: 'Storey Park',
    round: 'Playoffs',
    isPlayoff: true,
    isForfeit: false,
    outcome: 'home',
    home: { key: 'iso', name: 'Isotopes', runs: 10, hits: null, errors: null },
    away: { key: 'ath', name: 'Athletics', runs: 9, hits: null, errors: null },
    ...extra,
  };
}

describe('GameList', () => {
  it('shows away at home with scores and bolds the winner', () => {
    render(<GameList games={[game()]} />);
    const row = screen.getByRole('listitem');
    expect(row.textContent).toContain('Athletics');
    expect(row.textContent).toContain('Isotopes');
    expect(row.textContent!.indexOf('Athletics')).toBeLessThan(row.textContent!.indexOf('Isotopes'));
    expect(within(row).getByText('Isotopes').closest('[data-winner="true"]')).toBeTruthy();
    expect(within(row).getByText('Athletics').closest('[data-winner="true"]')).toBeNull();
    expect(within(row).getByText('10')).toBeTruthy();
    expect(within(row).getByText('9')).toBeTruthy();
  });

  it('shows Forfeit in place of a score', () => {
    render(
      <GameList
        games={[
          game({
            isForfeit: true,
            outcome: 'away',
            home: { key: 'iso', name: 'Isotopes', runs: null, hits: null, errors: null },
            away: { key: 'ath', name: 'Athletics', runs: null, hits: null, errors: null },
          }),
        ]}
      />,
    );
    expect(screen.getByText('Forfeit')).toBeTruthy();
    expect(screen.getByText('Athletics').closest('[data-winner="true"]')).toBeTruthy();
  });

  it('shows R H E only when the game has hits or errors', () => {
    const { rerender } = render(<GameList games={[game()]} />);
    expect(screen.queryByText('H')).toBeNull();
    rerender(
      <GameList
        games={[
          game({
            home: { key: 'iso', name: 'Isotopes', runs: 10, hits: 12, errors: 1 },
            away: { key: 'ath', name: 'Athletics', runs: 9, hits: 14, errors: 7 },
          }),
        ]}
      />,
    );
    expect(screen.getByText('H')).toBeTruthy();
    expect(screen.getByText('E')).toBeTruthy();
    expect(screen.getByText('14')).toBeTruthy();
    expect(screen.getByText('7')).toBeTruthy();
  });

  it('shows the time and location when present', () => {
    const { rerender } = render(<GameList games={[game()]} />);
    expect(screen.getByText(/7:00 PM/)).toBeTruthy();
    expect(screen.getByText(/Storey Park/)).toBeTruthy();
    rerender(<GameList games={[game({ gameTime: null, location: null })]} />);
    expect(screen.queryByText(/PM|AM/)).toBeNull();
    expect(screen.queryByText(/Storey Park/)).toBeNull();
  });
  it('labels hits and errors beside Forfeit when a forfeit has them', () => {
    render(
      <GameList
        games={[
          game({
            isForfeit: true,
            outcome: 'away',
            home: { key: 'iso', name: 'Isotopes', runs: null, hits: 0, errors: 2 },
            away: { key: 'ath', name: 'Athletics', runs: null, hits: 3, errors: 0 },
          }),
        ]}
      />,
    );
    expect(screen.getByText('Forfeit')).toBeTruthy();
    expect(screen.getByText('H')).toBeTruthy();
    expect(screen.getByText('E')).toBeTruthy();
    expect(screen.queryByText('R')).toBeNull();
  });
});
