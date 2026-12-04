/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { LeagueAdminClient } from '../LeagueAdminClient';

const L = '11111111-1111-4111-8111-111111111111';
const TEAM = '33333333-3333-4333-8333-333333333333';
const OPP = '44444444-4444-4444-8444-444444444444';

const mockPush = jest.fn();
const mockRefresh = jest.fn();
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush, refresh: mockRefresh }),
}));

const mockCreateManaged = jest.fn();
jest.mock('../actions', () => ({
  addLeagueDivisionAction: jest.fn(),
  createLeagueManagedTeamAction: (...a: unknown[]) => mockCreateManaged(...a),
  removeLeagueDivisionAction: jest.fn(),
  removeLeagueStaffAction: jest.fn(),
  removeLeagueTeamAction: jest.fn(),
  setLeagueTeamActiveAction: jest.fn(),
  setLeagueSchedulesGamesAction: jest.fn(),
  setLeagueTeamDivisionAction: jest.fn(),
}));

const mockInsertOpponent = jest.fn();
jest.mock('@/lib/supabase/client', () => ({
  createBrowserClient: () => ({
    from: (table: string) => ({
      insert: () => {
        const result =
          table === 'opponent_teams'
            ? { data: { id: '44444444-4444-4444-8444-444444444444' }, error: null }
            : { error: null };
        mockInsertOpponent(table);
        return { select: () => ({ single: async () => result }), then: (r: (v: unknown) => void) => r(result) };
      },
    }),
  }),
}));
jest.mock('../LeagueScoringSettingsForm', () => ({ LeagueScoringSettingsForm: () => null }));

const teams = [
  { id: 'm1', teamId: TEAM, teamName: 'Falcons', organization: null, divisionId: null, isActive: true },
  { id: 'm2', teamId: OPP, teamName: 'Rivals', organization: null, divisionId: null, isOpponentTeam: true, isActive: true },
];

function renderClient(isAdmin: boolean, schedulesGames = true) {
  return render(
    <LeagueAdminClient
      leagueId={L}
      teams={teams}
      divisions={[]}
      staff={[]}
      isAdmin={isAdmin}
      schedulesGames={schedulesGames}
      canChangeScheduling
    />,
  );
}

beforeEach(() => jest.clearAllMocks());

describe('league admin team links', () => {
  it('gives admins a roster link on every team', () => {
    renderClient(true);
    expect(screen.getByRole('link', { name: 'Falcons' }).getAttribute('href')).toBe(
      `/league/admin/teams/${TEAM}?leagueId=${L}`,
    );
    expect(screen.getByRole('link', { name: 'Rivals' }).getAttribute('href')).toBe(
      `/league/admin/opponent-teams/${OPP}?leagueId=${L}`,
    );
  });

  it('shows managers plain text for real teams and keeps the opponent link', () => {
    renderClient(false);
    expect(screen.queryByRole('link', { name: 'Falcons' })).toBeNull();
    expect(screen.getByText('Falcons')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Rivals' })).toBeTruthy();
  });

  it('shows an inactive real team as plain text and keeps an inactive opponent link', () => {
    render(
      <LeagueAdminClient
        leagueId={L}
        teams={teams.map((team) => ({ ...team, isActive: false }))}
        divisions={[]}
        staff={[]}
        canChangeScheduling
        isAdmin
        schedulesGames
      />,
    );
    expect(screen.queryByRole('link', { name: 'Falcons' })).toBeNull();
    expect(screen.getByText('Falcons')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Rivals' })).toBeTruthy();
  });
});

describe('creating a team', () => {
  function submitManaged() {
    fireEvent.change(screen.getByPlaceholderText('Team name *'), { target: { value: 'Hawks' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create team' }));
  }

  it('opens the add players page for a created league team', async () => {
    mockCreateManaged.mockResolvedValue({ teamId: 'new-team' });
    renderClient(true);
    submitManaged();
    await waitFor(() =>
      expect(mockPush).toHaveBeenCalledWith(`/league/admin/teams/new-team/add?leagueId=${L}&new=1`),
    );
  });

  it('stays and shows the error when the create fails', async () => {
    mockCreateManaged.mockResolvedValue({ error: 'Nope.' });
    renderClient(true);
    submitManaged();
    expect(await screen.findByText('Nope.')).toBeTruthy();
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('opens the add players page for a created opponent team', async () => {
    renderClient(true, false);
    fireEvent.change(screen.getByPlaceholderText('Team name *'), { target: { value: 'Rivals 2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create Opponent Team' }));
    await waitFor(() =>
      expect(mockPush).toHaveBeenCalledWith(`/league/admin/opponent-teams/${OPP}/add?leagueId=${L}&new=1`),
    );
    expect(mockRefresh).toHaveBeenCalledTimes(1);
    expect(mockRefresh.mock.invocationCallOrder[0]).toBeLessThan(mockPush.mock.invocationCallOrder[0]);
  });
});
