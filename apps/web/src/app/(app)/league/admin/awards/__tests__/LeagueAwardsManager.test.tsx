/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { LeagueAwardsAdminView } from '@/lib/services/league-admin/league-awards';
import { LeagueAwardsManager } from '../LeagueAwardsManager';

const L = '11111111-1111-4111-8111-111111111111';
const CHAMPION = '22222222-2222-4222-8222-000000000000';
const MVP = '22222222-2222-4222-8222-000000000001';
const TEAM_A = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001';
const TEAM_B = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000002';
const HIST = 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001';
const P1 = 'cccccccc-cccc-4ccc-8ccc-000000000001';

const mockRefresh = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mockRefresh }) }));

const mockActions = {
  saveLeagueAwardAction: jest.fn(),
  deleteLeagueAwardAction: jest.fn(),
  moveLeagueAwardAction: jest.fn(),
  setLeagueChampionAction: jest.fn(),
  clearLeagueChampionAction: jest.fn(),
  saveAwardWinnerAction: jest.fn(),
  removeAwardWinnerAction: jest.fn(),
  addAwardSeasonAction: jest.fn(),
  removeAwardSeasonAction: jest.fn(),
};
jest.mock('../actions', () =>
  Object.fromEntries(
    Object.keys({
      saveLeagueAwardAction: 0,
      deleteLeagueAwardAction: 0,
      moveLeagueAwardAction: 0,
      setLeagueChampionAction: 0,
      clearLeagueChampionAction: 0,
      saveAwardWinnerAction: 0,
      removeAwardWinnerAction: 0,
      addAwardSeasonAction: 0,
      removeAwardSeasonAction: 0,
    }).map((name) => [name, (...a: unknown[]) => mockActions[name as keyof typeof mockActions](...a)]),
  ),
);

const confirmSpy = jest.spyOn(window, 'confirm');

function view(overrides: Partial<LeagueAwardsAdminView> = {}): LeagueAwardsAdminView {
  return {
    leagueId: L,
    leagueName: 'Valley League',
    setupComplete: true,
    currentSeason: '2026 Summer',
    seasons: [
      { season: '2026 Summer', isCurrent: true, addedHere: false, hasWinners: false },
      { season: '2025 Summer', isCurrent: false, addedHere: false, hasWinners: true },
      { season: '2023 Summer', isCurrent: false, addedHere: false, hasWinners: false },
    ],
    awards: [
      {
        id: CHAMPION,
        name: 'League Champion',
        description: '',
        recipient: 'team',
        isChampion: true,
        sortOrder: 0,
        updatedAt: 'a0',
        winnerCount: 1,
      },
      {
        id: MVP,
        name: 'MVP',
        description: 'Most valuable',
        recipient: 'player',
        isChampion: false,
        sortOrder: 0,
        updatedAt: 'a1',
        winnerCount: 0,
      },
    ],
    winners: [
      {
        id: 'w1',
        awardId: CHAMPION,
        season: '2025 Summer',
        playerId: null,
        playerName: '',
        jerseyNumber: null,
        team: { kind: 'team', teamId: TEAM_A },
        teamName: 'Mudcats',
        note: '18-4',
        updatedAt: 'wv1',
      },
    ],
    teams: [
      { ref: { kind: 'team', teamId: TEAM_A }, name: 'Mudcats', group: 'league' },
      { ref: { kind: 'team', teamId: TEAM_B }, name: 'River Hawks', group: 'league' },
      { ref: { kind: 'opponent', opponentTeamId: HIST }, name: 'Eastside Expos', group: 'past' },
    ],
    players: [
      {
        playerId: P1,
        name: 'Derek Chen',
        jerseyNumber: 7,
        teamName: 'Mudcats',
        currentTeam: { kind: 'team', teamId: TEAM_A },
        seasonTeams: { '2025 Summer': { kind: 'team', teamId: TEAM_B } },
      },
    ],
    missingChampionSeasons: ['2023 Summer'],
    ...overrides,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  confirmSpy.mockReturnValue(true);
  for (const action of Object.values(mockActions)) action.mockResolvedValue(null);
});

describe('LeagueAwardsManager', () => {
  it('should show League Champion first and the missing-champion banner naming 2023 Summer', () => {
    render(<LeagueAwardsManager view={view()} readOnly={false} />);
    const banner = screen.getByText(/No League Champion entered for/);
    expect(within(banner).getByRole('button', { name: '2023 Summer' })).toBeTruthy();
    const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(headings[0]).toContain('League Champion');
    expect(headings[1]).toBe('MVP');
    expect(screen.getByText('Mudcats')).toBeTruthy();
  });

  it("should default the team to the player's team that season when a player is picked", async () => {
    render(<LeagueAwardsManager view={view()} readOnly={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add winner' }));
    fireEvent.change(screen.getByLabelText('Player'), { target: { value: 'derek' } });
    fireEvent.click(screen.getByRole('button', { name: /Derek Chen/ }));
    expect((screen.getByLabelText('Team that season') as HTMLSelectElement).value).toBe(`team:${TEAM_B}`);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(mockActions.saveAwardWinnerAction).toHaveBeenCalledWith({
        leagueId: L,
        awardId: MVP,
        season: '2025 Summer',
        playerId: P1,
        team: { kind: 'team', teamId: TEAM_B },
        note: '',
      }),
    );
    await waitFor(() => expect(mockRefresh).toHaveBeenCalled());
  });

  it('should send expectedUpdatedAt when changing a champion', async () => {
    render(<LeagueAwardsManager view={view()} readOnly={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    fireEvent.change(screen.getByLabelText('Champion team'), { target: { value: `opponent:${HIST}` } });
    fireEvent.click(screen.getByRole('button', { name: 'Save champion' }));
    await waitFor(() =>
      expect(mockActions.setLeagueChampionAction).toHaveBeenCalledWith({
        leagueId: L,
        season: '2025 Summer',
        team: { kind: 'opponent', opponentTeamId: HIST },
        note: '18-4',
        expectedUpdatedAt: 'wv1',
      }),
    );
  });

  it("should show the action's error message and keep the form open", async () => {
    mockActions.setLeagueChampionAction.mockResolvedValue("Another admin just entered this season's champion. Reload to see it.");
    render(<LeagueAwardsManager view={view()} readOnly={false} />);
    fireEvent.change(screen.getByLabelText('Season'), { target: { value: '2023 Summer' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enter champion' }));
    fireEvent.change(screen.getByLabelText('Champion team'), { target: { value: `team:${TEAM_B}` } });
    fireEvent.click(screen.getByRole('button', { name: 'Save champion' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Another admin just entered');
    expect(screen.getByRole('button', { name: 'Save champion' })).toBeTruthy();
    expect(mockActions.setLeagueChampionAction).toHaveBeenCalledWith(
      expect.not.objectContaining({ expectedUpdatedAt: expect.anything() }),
    );
    expect(mockRefresh).not.toHaveBeenCalled();
  });

  it('should send the version a winner form opened with, even after the page refreshes under it', async () => {
    const mvpWinner = {
      id: 'w2',
      awardId: MVP,
      season: '2025 Summer',
      playerId: P1,
      playerName: 'Derek Chen',
      jerseyNumber: 7,
      team: { kind: 'team' as const, teamId: TEAM_B },
      teamName: 'River Hawks',
      note: '.412',
      updatedAt: 'w2-v1',
    };
    const first = view({ winners: [...view().winners, mvpWinner] });
    const { rerender } = render(<LeagueAwardsManager view={first} readOnly={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    rerender(
      <LeagueAwardsManager
        view={{ ...first, winners: [first.winners[0], { ...mvpWinner, note: 'changed elsewhere', updatedAt: 'w2-v2' }] }}
        readOnly={false}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(mockActions.saveAwardWinnerAction).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'w2', note: '.412', expectedUpdatedAt: 'w2-v1' }),
      ),
    );
  });

  it('should send the version an award form opened with, even after the page refreshes under it', async () => {
    const first = view();
    const { rerender } = render(<LeagueAwardsManager view={first} readOnly={false} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Award types' }));
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    rerender(
      <LeagueAwardsManager
        view={{ ...first, awards: first.awards.map((a) => (a.id === MVP ? { ...a, updatedAt: 'a1-v2' } : a)) }}
        readOnly={false}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save award' }));
    await waitFor(() =>
      expect(mockActions.saveLeagueAwardAction).toHaveBeenCalledWith(
        expect.objectContaining({ id: MVP, expectedUpdatedAt: 'a1' }),
      ),
    );
  });

  it('should disable every control when readOnly', () => {
    render(<LeagueAwardsManager view={view({ setupComplete: false })} readOnly />);
    expect(screen.getByText('Finish setting up the league to record awards.')).toBeTruthy();
    for (const button of screen.queryAllByRole('button')) {
      if (button.getAttribute('role') === 'tab' || button.getAttribute('aria-selected') !== null) continue;
      expect((button as HTMLButtonElement).disabled).toBe(true);
    }
    fireEvent.click(screen.getByRole('tab', { name: 'Award types' }));
    expect((screen.getByRole('button', { name: 'Add award' }) as HTMLButtonElement).disabled).toBe(true);
  });
});
