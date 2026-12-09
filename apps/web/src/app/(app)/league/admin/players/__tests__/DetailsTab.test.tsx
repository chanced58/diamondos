/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { DetailsTab } from '../history-edit/DetailsTab';
import { updateHistoryPlayer } from '../actions';

jest.mock('../actions', () => ({ updateHistoryPlayer: jest.fn() }));

const update = updateHistoryPlayer as jest.MockedFunction<typeof updateHistoryPlayer>;

const details = {
  playerId: 'p1', firstName: 'Pat', lastName: 'Jones', jerseyNumber: 9, primaryPosition: 'pitcher',
  bats: 'right', throws: 'left', dateOfBirth: '2010-05-01', graduationYear: 2028, hasAccount: false,
};

describe('DetailsTab', () => {
  beforeEach(() => {
    update.mockReset();
    update.mockResolvedValue({ ok: true, data: { playerId: 'p1', note: null } });
  });

  it('should disable Save while nothing differs', () => {
    render(<DetailsTab leagueId="l1" details={details} onDone={jest.fn()} />);
    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('should send only changed fields', async () => {
    const onDone = jest.fn();
    render(<DetailsTab leagueId="l1" details={details} onDone={onDone} />);
    fireEvent.change(screen.getByLabelText('Last name *'), { target: { value: 'Smith' } });
    fireEvent.change(screen.getByLabelText('Date of birth'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(null));
    expect(update).toHaveBeenCalledWith({ leagueId: 'l1', playerId: 'p1', lastName: 'Smith', dateOfBirth: null });
  });

  it('should send jersey 0 as 0', async () => {
    render(<DetailsTab leagueId="l1" details={details} onDone={jest.fn()} />);
    fireEvent.change(screen.getByLabelText('Jersey #'), { target: { value: '0' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(update).toHaveBeenCalledWith({ leagueId: 'l1', playerId: 'p1', jerseyNumber: 0 });
  });

  it("should show the service's error and stay open", async () => {
    update.mockResolvedValue({ ok: false, code: 'conflict', message: 'Nope.' });
    const onDone = jest.fn();
    render(<DetailsTab leagueId="l1" details={details} onDone={onDone} />);
    fireEvent.change(screen.getByLabelText('First name *'), { target: { value: 'Sam' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Nope.')).toBeTruthy();
    expect(onDone).not.toHaveBeenCalled();
  });

  it('should save another field for an imported player with no last name, leaving the name untouched', async () => {
    const onDone = jest.fn();
    render(<DetailsTab leagueId="l1" details={{ ...details, firstName: 'Bob', lastName: '' }} onDone={onDone} />);
    fireEvent.change(screen.getByLabelText('Jersey #'), { target: { value: '12' } });
    const save = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement;
    expect(save.disabled).toBe(false);
    expect((screen.getByLabelText('Last name *') as HTMLInputElement).required).toBe(false);
    fireEvent.click(save);
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(null));
    expect(update).toHaveBeenCalledWith({ leagueId: 'l1', playerId: 'p1', jerseyNumber: 12 });
  });

  it('should refuse a changed name left blank and say so', () => {
    render(<DetailsTab leagueId="l1" details={details} onDone={jest.fn()} />);
    fireEvent.change(screen.getByLabelText('First name *'), { target: { value: '  ' } });
    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('Enter a first name.')).toBeTruthy();
    fireEvent.submit(screen.getByLabelText('First name *').closest('form') as HTMLFormElement);
    expect(update).not.toHaveBeenCalled();
  });

  it('should accept a name filled in for an imported player who had none', async () => {
    const onDone = jest.fn();
    render(<DetailsTab leagueId="l1" details={{ ...details, firstName: 'Bob', lastName: '' }} onDone={onDone} />);
    fireEvent.change(screen.getByLabelText('Last name *'), { target: { value: 'Smith' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(null));
    expect(update).toHaveBeenCalledWith({ leagueId: 'l1', playerId: 'p1', lastName: 'Smith' });
  });
});
