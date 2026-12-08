/** @jest-environment jsdom */
import { fireEvent, render, screen } from '@testing-library/react';
import type { HistoricalLeaguePlayer } from '@baseball/shared';
import { LeagueHistoryList } from '../LeagueHistoryList';

const players: HistoricalLeaguePlayer[] = [
  { playerId: 'p1', firstName: 'Pat', lastName: 'Imported', jerseyNumber: 9, lastTeamName: 'Eagles', lastSeason: '2025', seasons: ['2025', 'Spring 2024'] },
  { playerId: 'p2', firstName: 'Olga', lastName: 'Alder', jerseyNumber: null, lastTeamName: null, lastSeason: '2023', seasons: ['2023'] },
];

describe('LeagueHistoryList', () => {
  it('should list each player with their last team and seasons', () => {
    render(<LeagueHistoryList players={players} canEdit={false} onAdd={jest.fn()} />);
    expect(screen.getByText('Eagles')).toBeTruthy();
    expect(screen.getByText('2025, Spring 2024')).toBeTruthy();
  });

  it('should show no Add buttons to league managers', () => {
    render(<LeagueHistoryList players={players} canEdit={false} onAdd={jest.fn()} />);
    expect(screen.queryByRole('button', { name: 'Add' })).toBeNull();
  });

  it('should hand the player to onAdd when an admin presses Add', () => {
    const onAdd = jest.fn();
    render(<LeagueHistoryList players={players} canEdit onAdd={onAdd} />);
    fireEvent.click(screen.getAllByRole('button', { name: 'Add' })[0]!);
    expect(onAdd).toHaveBeenCalledWith('p1');
  });

  it('should say when no imported players are waiting', () => {
    render(<LeagueHistoryList players={[]} canEdit onAdd={jest.fn()} />);
    expect(screen.getByText('No imported players are waiting to be added.')).toBeTruthy();
  });

  it('should filter by search', () => {
    render(<LeagueHistoryList players={players} canEdit={false} onAdd={jest.fn()} />);
    fireEvent.change(screen.getByLabelText('Search league history'), { target: { value: 'olga' } });
    expect(screen.queryByText('Eagles')).toBeNull();
    expect(screen.getByText(/Olga/)).toBeTruthy();
  });
});
