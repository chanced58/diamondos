/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { HistoricalLeaguePlayer } from '@baseball/shared';
import { AddLeaguePlayerDialog } from '../AddLeaguePlayerDialog';
import { registerHistoricalLeaguePlayer } from '../actions';

jest.mock('../actions', () => ({
  createLeaguePlayer: jest.fn(),
  registerHistoricalLeaguePlayer: jest.fn(),
}));

const register = registerHistoricalLeaguePlayer as jest.MockedFunction<typeof registerHistoricalLeaguePlayer>;

const players: HistoricalLeaguePlayer[] = [
  { playerId: 'p1', firstName: 'Pat', lastName: 'Imported', jerseyNumber: 9, lastTeamName: 'Eagles', lastSeason: '2025', seasons: ['2025'] },
  { playerId: 'p2', firstName: 'Olga', lastName: 'Alder', jerseyNumber: 4, lastTeamName: null, lastSeason: '2023', seasons: ['2023'] },
];

describe('AddLeaguePlayerDialog', () => {
  beforeEach(() => {
    register.mockReset();
    register.mockResolvedValue({ ok: true } as Awaited<ReturnType<typeof registerHistoricalLeaguePlayer>>);
  });

  it('should not carry one picked player’s date of birth and position over to the next', async () => {
    render(
      <AddLeaguePlayerDialog
        leagueId="l1"
        teams={[]}
        historyPlayers={players}
        onClose={jest.fn()}
        onSuccess={jest.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'From league history' }));
    fireEvent.click(screen.getByRole('button', { name: /Pat Imported/ }));
    fireEvent.change(screen.getByLabelText('Date of birth'), { target: { value: '2008-04-01' } });
    fireEvent.change(screen.getByLabelText('Primary position'), { target: { value: 'catcher' } });

    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    fireEvent.click(screen.getByRole('button', { name: /Olga Alder/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Add Player' }));

    await waitFor(() => expect(register).toHaveBeenCalledTimes(1));
    const input = register.mock.calls[0]![0];
    expect(input).toMatchObject({ playerId: 'p2', jerseyNumber: 4 });
    expect(input.dateOfBirth).toBeUndefined();
    expect(input.primaryPosition).toBeUndefined();
  });
});
