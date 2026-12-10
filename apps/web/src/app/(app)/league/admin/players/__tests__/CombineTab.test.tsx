/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CombineTab } from '../history-edit/CombineTab';
import { combineHistoryPlayerAction, searchHistoryCombineCandidates } from '../actions';

jest.mock('../actions', () => ({
  searchHistoryCombineCandidates: jest.fn(),
  combineHistoryPlayerAction: jest.fn(),
}));

const search = searchHistoryCombineCandidates as jest.MockedFunction<typeof searchHistoryCombineCandidates>;
const combine = combineHistoryPlayerAction as jest.MockedFunction<typeof combineHistoryPlayerAction>;

const details = {
  playerId: 'p1', firstName: 'Bob', lastName: 'Jones', jerseyNumber: null, primaryPosition: null,
  bats: null, throws: null, dateOfBirth: null, graduationYear: null, hasAccount: false,
};
const candidate = { playerId: 'k1', name: 'Robert Jones', teamLabel: 'Eagles', seasons: ['2024', '2025'], nameManagedHere: true };

async function pick(managed = true, leagueSlug: string | null = 'metro') {
  search.mockResolvedValue({ ok: true, data: [{ ...candidate, nameManagedHere: managed }] });
  const onDone = jest.fn();
  render(<CombineTab leagueId="l1" leagueSlug={leagueSlug} details={details} onDone={onDone} />);
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Ro' } });
  fireEvent.click(await screen.findByRole('button', { name: /Robert Jones/ }));
  return onDone;
}

describe('CombineTab', () => {
  beforeEach(() => {
    search.mockReset();
    combine.mockReset();
    combine.mockResolvedValue({ ok: true, data: { mergeId: 'm1', note: null } });
  });

  it('should show only the account note for a player with an app account', () => {
    render(<CombineTab leagueId="l1" leagueSlug="metro" details={{ ...details, hasAccount: true }} onDone={jest.fn()} />);
    expect(screen.getByText('This player has an app account. Activate them first, then combine the other record into them from their player page.')).toBeTruthy();
    expect(screen.queryByRole('searchbox')).toBeNull();
  });

  it('should search after two letters', async () => {
    search.mockResolvedValue({ ok: true, data: [candidate] });
    render(<CombineTab leagueId="l1" leagueSlug="metro" details={details} onDone={jest.fn()} />);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'R' } });
    await new Promise((r) => setTimeout(r, 400));
    expect(search).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Ro' } });
    expect(await screen.findByText(/Robert Jones/)).toBeTruthy();
    expect(search).toHaveBeenCalledWith('l1', 'p1', 'Ro');
    expect(screen.getByText(/Eagles/)).toBeTruthy();
    expect(screen.getByText(/2024, 2025/)).toBeTruthy();
  });

  it('should clear old candidates as soon as the query changes', async () => {
    search.mockResolvedValueOnce({ ok: true, data: [{ ...candidate, name: 'Pat Smith' }] });
    render(<CombineTab leagueId="l1" leagueSlug="metro" details={details} onDone={jest.fn()} />);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Pa' } });
    expect(await screen.findByText('Pat Smith')).toBeTruthy();
    search.mockReturnValueOnce(new Promise(() => {}));
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Pat' } });
    expect(screen.queryByText('Pat Smith')).toBeNull();
  });

  it('should show a candidate with no seasons without a stray separator', async () => {
    search.mockResolvedValue({ ok: true, data: [{ ...candidate, teamLabel: 'Free agent', seasons: [] }] });
    render(<CombineTab leagueId="l1" leagueSlug="metro" details={details} onDone={jest.fn()} />);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Ro' } });
    await screen.findByText('Robert Jones');
    expect(screen.getByText('Free agent').textContent).toBe('Free agent');
    expect(screen.queryByText(/·/)).toBeNull();
  });

  it("should default the name to the kept player's", async () => {
    await pick();
    expect((screen.getByLabelText('Use Robert Jones') as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText('Use Bob Jones') as HTMLInputElement).checked).toBe(false);
    expect(
      screen.getByText((_, el) => el?.tagName === 'P' && el.textContent === "Combine Bob Jones into Robert Jones for all seasons. Undo it from the kept player's page. Undo doesn't change the name back."),
    ).toBeTruthy();
  });

  it('should disable the history name when the kept record is managed elsewhere', async () => {
    await pick(false);
    expect((screen.getByLabelText('Use Bob Jones') as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByText("This player's record is managed outside this league, so their name can't be changed here.")).toBeTruthy();
  });

  it('should send useHistoryName true when picked', async () => {
    const onDone = await pick();
    fireEvent.click(screen.getByLabelText('Use Bob Jones'));
    fireEvent.click(screen.getByRole('button', { name: 'Combine' }));
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(null));
    expect(combine).toHaveBeenCalledWith({ leagueId: 'l1', historyPlayerId: 'p1', keptPlayerId: 'k1', useHistoryName: true });
  });

  it('should show the refusal message', async () => {
    combine.mockResolvedValue({ ok: false, code: 'conflict', message: 'Nope.' });
    const onDone = await pick();
    fireEvent.click(screen.getByRole('button', { name: 'Combine' }));
    expect(await screen.findByText('Nope.')).toBeTruthy();
    expect(onDone).not.toHaveBeenCalled();
  });

  it("should link the kept player's page in a new tab", async () => {
    await pick();
    const link = screen.getByRole('link', { name: "the kept player's page" });
    expect(link.getAttribute('href')).toBe('/l/metro/player/k1');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
  });

  it('should name the page without a link when the league has no site slug', async () => {
    await pick(true, null);
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByText(/Undo it from the kept player's page\./)).toBeTruthy();
  });
});
