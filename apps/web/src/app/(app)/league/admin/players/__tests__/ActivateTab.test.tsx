/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ActivateTab } from '../history-edit/ActivateTab';
import { registerHistoricalLeaguePlayer } from '../actions';

jest.mock('../actions', () => ({ registerHistoricalLeaguePlayer: jest.fn() }));

const register = registerHistoricalLeaguePlayer as jest.MockedFunction<typeof registerHistoricalLeaguePlayer>;

const details = {
  playerId: 'p1', firstName: 'Pat', lastName: 'Jones', jerseyNumber: 9, primaryPosition: null,
  bats: null, throws: null, dateOfBirth: null, graduationYear: null, hasAccount: false,
};
const teams = [{ id: 't1', name: 'Eagles' }];

describe('ActivateTab', () => {
  beforeEach(() => {
    register.mockReset();
    register.mockResolvedValue({ ok: true, data: { playerId: 'p1' } });
  });

  it('should prefill the jersey and default to free agent', () => {
    render(<ActivateTab leagueId="l1" details={details} teams={teams} defaultJersey={9} onDone={jest.fn()} />);
    expect((screen.getByLabelText('Jersey #') as HTMLInputElement).value).toBe('9');
    expect((screen.getByLabelText('Assign to team') as HTMLSelectElement).value).toBe('');
  });

  it('should register with the picked team and omit blanks', async () => {
    const onDone = jest.fn();
    render(<ActivateTab leagueId="l1" details={details} teams={teams} defaultJersey={9} onDone={onDone} />);
    fireEvent.change(screen.getByLabelText('Assign to team'), { target: { value: 't1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Activate' }));
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(null));
    expect(register).toHaveBeenCalledWith({
      leagueId: 'l1', playerId: 'p1', dateOfBirth: undefined, jerseyNumber: 9, primaryPosition: undefined, teamId: 't1',
    });
  });

  it('should activate a player whose position is infield with it in the payload', async () => {
    const onDone = jest.fn();
    render(<ActivateTab leagueId="l1" details={{ ...details, primaryPosition: 'infield' }} teams={teams} defaultJersey={9} onDone={onDone} />);
    fireEvent.click(screen.getByRole('button', { name: 'Activate' }));
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(null));
    expect(register).toHaveBeenCalledWith(expect.objectContaining({ primaryPosition: 'infield' }));
  });

  it('should show a refusal message', async () => {
    register.mockResolvedValue({ ok: false, code: 'conflict', message: 'Nope.' });
    const onDone = jest.fn();
    render(<ActivateTab leagueId="l1" details={details} teams={teams} defaultJersey={9} onDone={onDone} />);
    fireEvent.click(screen.getByRole('button', { name: 'Activate' }));
    expect(await screen.findByText('Nope.')).toBeTruthy();
    expect(onDone).not.toHaveBeenCalled();
  });

  it('should default the jersey to the history row, not the record, when they differ', async () => {
    const onDone = jest.fn();
    render(
      <ActivateTab leagueId="l1" details={{ ...details, jerseyNumber: null }} teams={teams} defaultJersey={12} onDone={onDone} />,
    );
    expect((screen.getByLabelText('Jersey #') as HTMLInputElement).value).toBe('12');
    fireEvent.click(screen.getByRole('button', { name: 'Activate' }));
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(null));
    expect(register).toHaveBeenCalledWith(expect.objectContaining({ jerseyNumber: 12 }));
  });

  it('should leave the jersey blank when the history row has none', () => {
    render(<ActivateTab leagueId="l1" details={details} teams={teams} defaultJersey={null} onDone={jest.fn()} />);
    expect((screen.getByLabelText('Jersey #') as HTMLInputElement).value).toBe('');
  });
});
