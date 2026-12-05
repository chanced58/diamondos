/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { LeagueSeasonCard } from '../LeagueSeasonCard';

const L = '11111111-1111-4111-8111-111111111111';

const mockRefresh = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mockRefresh }) }));

const mockStart = jest.fn();
jest.mock('../actions', () => ({ startLeagueSeasonAction: (...a: unknown[]) => mockStart(...a) }));

const confirmSpy = jest.spyOn(window, 'confirm');

beforeEach(() => {
  jest.clearAllMocks();
  confirmSpy.mockReturnValue(true);
});

const term = () => (screen.getByLabelText('Term') as HTMLSelectElement).value;
const year = () => (screen.getByLabelText('Year') as HTMLSelectElement).value;

describe('LeagueSeasonCard', () => {
  it('should default to the term after the current season', () => {
    const { unmount } = render(<LeagueSeasonCard leagueId={L} currentSeason="Fall 2026" canEdit />);
    expect([term(), year()]).toEqual(['Winter', '2026']);
    unmount();
    render(<LeagueSeasonCard leagueId={L} currentSeason="Winter 2026" canEdit />);
    expect([term(), year()]).toEqual(['Spring', '2027']);
  });

  it('should confirm what happens, then start the season', async () => {
    mockStart.mockResolvedValue({ result: { season: 'Winter 2026', switched: ['Hawks'], notSwitched: [], failed: [] } });
    render(<LeagueSeasonCard leagueId={L} currentSeason="Fall 2026" canEdit />);
    fireEvent.click(screen.getByRole('button', { name: 'Start Winter 2026' }));
    expect(confirmSpy).toHaveBeenCalledWith(
      'Teams in this league will switch to Winter 2026. The league home will show Winter 2026; past seasons stay in the season list.',
    );
    await waitFor(() => expect(mockStart).toHaveBeenCalledWith(L, 'Winter', 2026));
    await waitFor(() => expect(mockRefresh).toHaveBeenCalled());
  });

  it('should ask before starting an earlier season', async () => {
    confirmSpy.mockReturnValueOnce(false);
    render(<LeagueSeasonCard leagueId={L} currentSeason="Fall 2026" canEdit />);
    fireEvent.change(screen.getByLabelText('Term'), { target: { value: 'Spring' } });
    fireEvent.change(screen.getByLabelText('Year'), { target: { value: '2026' } });
    fireEvent.click(screen.getByRole('button', { name: 'Start Spring 2026' }));
    expect(confirmSpy).toHaveBeenCalledWith('Spring 2026 is earlier than the current season Fall 2026. Make it current?');
    expect(mockStart).not.toHaveBeenCalled();
  });

  it('should show teams that were not switched or failed', async () => {
    mockStart.mockResolvedValue({
      result: {
        season: 'Winter 2026',
        switched: ['Hawks'],
        notSwitched: [{ teamName: 'Owls', otherLeagueName: 'Summer League' }],
        failed: ['Bears'],
      },
    });
    render(<LeagueSeasonCard leagueId={L} currentSeason="Fall 2026" canEdit />);
    fireEvent.click(screen.getByRole('button', { name: 'Start Winter 2026' }));
    expect(await screen.findByText(/Owls stayed on its Summer League season/)).toBeTruthy();
    expect(screen.getByText(/Couldn’t start it for Bears/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it('should show an error the action returns', async () => {
    mockStart.mockResolvedValue({ error: 'Only league admins can start a new season.' });
    render(<LeagueSeasonCard leagueId={L} currentSeason="Fall 2026" canEdit />);
    fireEvent.click(screen.getByRole('button', { name: 'Start Winter 2026' }));
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Only league admins can start a new season.');
  });

  it("should be read-only when the viewer can't edit", () => {
    render(<LeagueSeasonCard leagueId={L} currentSeason="Fall 2026" canEdit={false} />);
    expect(screen.getByText('Fall 2026')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('should retry the season that failed, not a new choice', async () => {
    mockStart.mockResolvedValue({ result: { season: 'Winter 2026', switched: [], notSwitched: [], failed: ['Bears'] } });
    render(<LeagueSeasonCard leagueId={L} currentSeason="Fall 2026" canEdit />);
    fireEvent.click(screen.getByRole('button', { name: 'Start Winter 2026' }));
    fireEvent.change(screen.getByLabelText('Term'), { target: { value: 'Summer' } });
    fireEvent.change(screen.getByLabelText('Year'), { target: { value: '2027' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(mockStart).toHaveBeenCalledTimes(2));
    expect(mockStart).toHaveBeenLastCalledWith(L, 'Winter', 2026);
  });

  it('should show an error and free the button when the action fails to reach the server', async () => {
    mockStart.mockRejectedValue(new Error('network down'));
    render(<LeagueSeasonCard leagueId={L} currentSeason="Fall 2026" canEdit />);
    fireEvent.click(screen.getByRole('button', { name: 'Start Winter 2026' }));
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Could not start the season. Try again.');
    expect((screen.getByRole('button', { name: 'Start Winter 2026' }) as HTMLButtonElement).disabled).toBe(false);
  });
});
