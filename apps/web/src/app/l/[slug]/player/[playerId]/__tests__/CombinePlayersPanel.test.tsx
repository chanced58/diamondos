/** @jest-environment jsdom */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { MergeCandidate, PlayerMergeSummary } from '@/lib/services/league-admin/player-merges';

const refresh = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));
jest.mock('../actions', () => ({
  searchMergeCandidatesAction: jest.fn(),
  createPlayerMergeAction: jest.fn(),
  undoPlayerMergeAction: jest.fn(),
}));

import { createPlayerMergeAction, searchMergeCandidatesAction, undoPlayerMergeAction } from '../actions';
import { CombinePlayersPanel } from '../_components/CombinePlayersPanel';

const search = searchMergeCandidatesAction as jest.Mock;
const create = createPlayerMergeAction as jest.Mock;
const undo = undoPlayerMergeAction as jest.Mock;

const BOB: MergeCandidate = {
  playerId: 'dup',
  name: 'Bob',
  seasons: [
    { season: 'Spring 2025', teamNames: ['Tigers'], source: 'live', plateAppearances: 41, inningsPitchedOuts: 0, keptHasLine: true },
    { season: 'Spring 2024', teamNames: ['Tigers'], source: 'import', plateAppearances: 58, inningsPitchedOuts: 9, keptHasLine: false },
  ],
};

const MERGE: PlayerMergeSummary = {
  id: 'm1',
  duplicatePlayerId: 'dup',
  duplicateName: 'Bob',
  seasons: ['Spring 2024'],
  createdAt: '2026-12-01T00:00:00Z',
  createdByName: 'Ada Admin',
};

function renderPanel(merges: PlayerMergeSummary[] = []) {
  return render(<CombinePlayersPanel slug="l1" leagueId="L1" playerId="kept" playerName="Robert Smith" merges={merges} />);
}

async function findBob() {
  fireEvent.click(screen.getByRole('button', { name: 'Combine a duplicate' }));
  fireEvent.change(screen.getByLabelText('Find the duplicate'), { target: { value: 'bo' } });
  await act(async () => {
    jest.advanceTimersByTime(300);
  });
  fireEvent.click(await screen.findByRole('radio', { name: /Bob/ }));
}

beforeEach(() => {
  jest.useFakeTimers();
  search.mockReset().mockResolvedValue({ candidates: [BOB] });
  create.mockReset().mockResolvedValue({ note: null });
  undo.mockReset().mockResolvedValue({ note: null });
  refresh.mockReset();
});

afterEach(() => {
  jest.useRealTimers();
});

describe('CombinePlayersPanel', () => {
  it("should list a candidate's seasons and default to all seasons", async () => {
    renderPanel();
    await findBob();
    expect(search).toHaveBeenCalledWith('L1', 'kept', 'bo');
    expect((screen.getByRole('radio', { name: /All seasons/ }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole('radio', { name: 'Only these seasons' }));
    expect(screen.getByRole('checkbox', { name: /Spring 2024 · Tigers · 58 PA · 3.0 IP \(imported\)/ })).toBeTruthy();
    expect(screen.getByText(/Robert Smith also has a line this season — they'll be added together/)).toBeTruthy();
  });

  it('should disable Combine when only these seasons is chosen with none ticked', async () => {
    renderPanel();
    await findBob();
    fireEvent.click(screen.getByRole('radio', { name: 'Only these seasons' }));
    expect((screen.getByRole('button', { name: 'Combine' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('checkbox', { name: /Spring 2025/ }));
    expect((screen.getByRole('button', { name: 'Combine' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('should combine the chosen seasons and refresh', async () => {
    renderPanel();
    await findBob();
    fireEvent.click(screen.getByRole('radio', { name: 'Only these seasons' }));
    fireEvent.click(screen.getByRole('checkbox', { name: /Spring 2025/ }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Combine' }));
    });
    expect(create).toHaveBeenCalledWith('l1', 'L1', 'dup', 'kept', ['Spring 2025']);
    expect(refresh).toHaveBeenCalled();
  });

  it('should combine a registered player with no stats as all seasons, with no season list', async () => {
    search.mockResolvedValue({ candidates: [{ playerId: 'new', name: 'Bobby Jones', seasons: [] }] });
    renderPanel();
    fireEvent.click(screen.getByRole('button', { name: 'Combine a duplicate' }));
    fireEvent.change(screen.getByLabelText('Find the duplicate'), { target: { value: 'bo' } });
    await act(async () => {
      jest.advanceTimersByTime(300);
    });
    fireEvent.click(await screen.findByRole('radio', { name: /Bobby Jones/ }));
    expect(screen.getByText('Bobby Jones').parentElement?.textContent).toBe('Bobby Jones');
    expect(screen.queryByRole('radio', { name: 'Only these seasons' })).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Combine' }));
    });
    expect(create).toHaveBeenCalledWith('l1', 'L1', 'new', 'kept', 'all');
  });

  it('should show a refusal in the panel', async () => {
    create.mockResolvedValue({ error: 'These records belong to two different app accounts.' });
    renderPanel();
    await findBob();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Combine' }));
    });
    expect(create).toHaveBeenCalledWith('l1', 'L1', 'dup', 'kept', 'all');
    expect(screen.getByRole('alert').textContent).toBe('These records belong to two different app accounts.');
    expect(refresh).not.toHaveBeenCalled();
  });

  it('should ask before undoing and undo on yes', async () => {
    const confirm = jest.spyOn(window, 'confirm').mockReturnValue(true);
    renderPanel([MERGE]);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    });
    expect(confirm).toHaveBeenCalledWith("Put Bob's Spring 2024 back on Bob's own record?");
    expect(undo).toHaveBeenCalledWith('l1', 'L1', 'm1');
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    confirm.mockRestore();
  });

  it('should ask about every season when undoing an all-seasons combine, and do nothing on no', async () => {
    const confirm = jest.spyOn(window, 'confirm').mockReturnValue(false);
    renderPanel([{ ...MERGE, seasons: null }]);
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(confirm).toHaveBeenCalledWith("Put all of Bob's seasons back on Bob's own record?");
    expect(undo).not.toHaveBeenCalled();
    confirm.mockRestore();
  });
});

describe('CombinePlayersPanel undo errors', () => {
  it('should show an undo refusal while the combine form is closed', async () => {
    const confirm = jest.spyOn(window, 'confirm').mockReturnValue(true);
    undo.mockResolvedValue({ error: 'This combine was already undone.' });
    renderPanel([MERGE]);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    });
    expect(screen.getByRole('alert').textContent).toBe('This combine was already undone.');
    expect(refresh).not.toHaveBeenCalled();
    confirm.mockRestore();
  });
});
