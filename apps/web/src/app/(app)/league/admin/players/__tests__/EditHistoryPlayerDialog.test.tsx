/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { HistoricalLeaguePlayer } from '@baseball/shared';
import { EditHistoryPlayerDialog } from '../EditHistoryPlayerDialog';
import { loadHistoryPlayer, searchHistoryCombineCandidates, updateHistoryPlayer } from '../actions';

jest.mock('../actions', () => ({
  loadHistoryPlayer: jest.fn(),
  updateHistoryPlayer: jest.fn(),
  registerHistoricalLeaguePlayer: jest.fn(),
  combineHistoryPlayerAction: jest.fn(),
  searchHistoryCombineCandidates: jest.fn(),
}));

const load = loadHistoryPlayer as jest.MockedFunction<typeof loadHistoryPlayer>;
const update = updateHistoryPlayer as jest.MockedFunction<typeof updateHistoryPlayer>;
const search = searchHistoryCombineCandidates as jest.MockedFunction<typeof searchHistoryCombineCandidates>;

const player: HistoricalLeaguePlayer = {
  playerId: 'p1', firstName: 'Pat', lastName: 'Jones', jerseyNumber: 9, lastTeamName: 'Eagles', lastSeason: '2025', seasons: ['2025'],
};
const details = {
  playerId: 'p1', firstName: 'Pat', lastName: 'Jones', jerseyNumber: 9, primaryPosition: null,
  bats: null, throws: null, dateOfBirth: null, graduationYear: null, hasAccount: false,
};

function open(onSuccess = jest.fn()) {
  render(<EditHistoryPlayerDialog leagueId="l1" leagueSlug="metro" player={player} teams={[]} onClose={jest.fn()} onSuccess={onSuccess} />);
  return onSuccess;
}

describe('EditHistoryPlayerDialog', () => {
  beforeEach(() => {
    load.mockReset();
    update.mockReset();
  });

  it('should be a labelled modal dialog while loading and once loaded', async () => {
    load.mockResolvedValue({ ok: true, data: details });
    open();
    const dialog = screen.getByRole('dialog', { name: 'Edit Pat Jones' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    await screen.findByRole('tab', { name: 'Details' });
    expect(screen.getByRole('dialog', { name: 'Edit Pat Jones' })).toBeTruthy();
  });

  it('should show the three tabs after load', async () => {
    load.mockResolvedValue({ ok: true, data: details });
    open();
    expect(await screen.findByRole('tab', { name: 'Details' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Activate' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Combine' })).toBeTruthy();
    expect(load).toHaveBeenCalledWith('l1', 'p1');
  });

  it('should keep an unsaved Details edit when switching tabs and back', async () => {
    load.mockResolvedValue({ ok: true, data: details });
    open();
    fireEvent.change(await screen.findByLabelText('First name *'), { target: { value: 'Samuel' } });
    fireEvent.click(screen.getByRole('tab', { name: 'Activate' }));
    expect(screen.getByRole('tab', { name: 'Activate' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: 'Details' }));
    expect((screen.getByLabelText('First name *') as HTMLInputElement).value).toBe('Samuel');
    expect(update).not.toHaveBeenCalled();
  });

  it('should show the load error message', async () => {
    load.mockResolvedValue({ ok: false, code: 'not_found', message: 'That player isn’t in this league’s history.' });
    open();
    expect(await screen.findByText('That player isn’t in this league’s history.')).toBeTruthy();
  });

  it('should call onSuccess directly when a save has no note', async () => {
    load.mockResolvedValue({ ok: true, data: details });
    update.mockResolvedValue({ ok: true, data: { playerId: 'p1', note: null } });
    const onSuccess = open();
    fireEvent.change(await screen.findByLabelText('First name *'), { target: { value: 'Sam' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
  });

  it('should show a note and wait for Close before onSuccess', async () => {
    load.mockResolvedValue({ ok: true, data: details });
    update.mockResolvedValue({ ok: true, data: { playerId: 'p1', note: 'Saved. The stats will finish updating within six hours.' } });
    const onSuccess = open();
    fireEvent.change(await screen.findByLabelText('First name *'), { target: { value: 'Sam' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Saved. The stats will finish updating within six hours.')).toBeTruthy();
    expect(onSuccess).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onSuccess).toHaveBeenCalled();
  });

  it("should default Activate's jersey to the history row while Details keeps the stored one", async () => {
    load.mockResolvedValue({ ok: true, data: { ...details, jerseyNumber: null } });
    open();
    const panels = await screen.findAllByRole('tabpanel', { hidden: true });
    const detailsPanel = panels.find((panel) => panel.id === 'history-edit-panel-details') as HTMLElement;
    const activatePanel = panels.find((panel) => panel.id === 'history-edit-panel-activate') as HTMLElement;
    expect((within(detailsPanel).getByLabelText('Jersey #') as HTMLInputElement).value).toBe('');
    expect((within(activatePanel).getByLabelText('Jersey #', { selector: 'input' }) as HTMLInputElement).value).toBe('9');
  });

  it('should limit the panel to the viewport height and scroll inside it', async () => {
    load.mockResolvedValue({ ok: true, data: details });
    open();
    await screen.findByRole('tab', { name: 'Details' });
    const panel = screen.getByRole('heading', { name: 'Edit Pat Jones' }).parentElement as HTMLElement;
    expect(panel.className).toContain('max-h-[90vh]');
    expect(panel.className).toContain('overflow-y-auto');
  });

  it("should pass the league's slug through to Combine's link to the kept player's page", async () => {
    load.mockResolvedValue({ ok: true, data: details });
    search.mockResolvedValue({
      ok: true,
      data: [{ playerId: 'k1', name: 'Robert Jones', teamLabel: 'Eagles', seasons: [], nameManagedHere: true }],
    });
    open();
    fireEvent.click(await screen.findByRole('tab', { name: 'Combine' }));
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Ro' } });
    fireEvent.click(await screen.findByRole('button', { name: /Robert Jones/ }));
    expect(screen.getByRole('link', { name: "the kept player's page" }).getAttribute('href')).toBe('/l/metro/player/k1');
  });
});
