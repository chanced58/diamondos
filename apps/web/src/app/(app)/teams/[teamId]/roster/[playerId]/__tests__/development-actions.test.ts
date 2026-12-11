import {
  createNoteAction,
  createPersonalGoalAction,
  createSeasonGoalAction,
  listNotesAction,
  loadDevelopmentAction,
  restorePersonalGoalAction,
  restoreSeasonGoalAction,
  setPersonalGoalsHiddenAction,
} from '../development-actions';

const mockRevalidatePath = jest.fn();
jest.mock('next/cache', () => ({
  revalidatePath: (...args: unknown[]) => mockRevalidatePath(...args),
}));
jest.mock('@/lib/supabase/server', () => ({
  createServerClient: () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }) },
  }),
}));
jest.mock('@supabase/supabase-js', () => ({ createClient: () => ({}) }));

const mockService = jest.fn();
/** Every mocked service forwards to `mockService` (a function declaration, so the hoisted mocks can call it). */
function mockForward() {
  return (...args: unknown[]) => mockService(...args);
}
jest.mock('@/lib/services/player-development/load-development', () => ({ loadPlayerDevelopment: mockForward() }));
jest.mock('@/lib/services/player-development/season-goals', () => ({
  createSeasonGoal: mockForward(),
  updateSeasonGoal: mockForward(),
  deleteSeasonGoal: mockForward(),
  moveSeasonGoal: mockForward(),
  restoreSeasonGoal: mockForward(),
}));
jest.mock('@/lib/services/player-development/player-notes', () => ({
  listPlayerNotes: mockForward(),
  createPlayerNote: mockForward(),
  updatePlayerNote: mockForward(),
  deletePlayerNote: mockForward(),
}));
jest.mock('@/lib/services/player-development/personal-goals', () => ({
  createPersonalGoal: mockForward(),
  updatePersonalGoal: mockForward(),
  deletePersonalGoal: mockForward(),
  restorePersonalGoal: mockForward(),
  setPersonalGoalsHidden: mockForward(),
}));

const TEAM = 't1';
const PLAYER = 'p1';
const ROSTER_PAGE = `/teams/${TEAM}/roster/${PLAYER}`;
const GOALS_PAGE = `/goals/${PLAYER}`;
const PERSONAL_GOALS_PAGE = '/players/me/goals';

beforeEach(() => {
  jest.clearAllMocks();
  mockService.mockResolvedValue({ ok: true, data: {} });
});

describe('development actions', () => {
  it('should refresh no page for a read of the goals and notes', async () => {
    await loadDevelopmentAction({ teamId: TEAM, playerId: PLAYER });
    await listNotesAction({ teamId: TEAM, playerId: PLAYER, section: 'shared', cursor: 'c1' });
    expect(mockRevalidatePath).not.toHaveBeenCalled();
  });

  it('should refresh the Goals & notes and roster player pages for a season goal write', async () => {
    await createSeasonGoalAction({ teamId: TEAM, playerId: PLAYER, title: 'Hit .300' });
    expect(mockRevalidatePath.mock.calls).toEqual([[GOALS_PAGE], [ROSTER_PAGE]]);
  });

  it('should refresh the Goals & notes and roster player pages for a note write', async () => {
    await createNoteAction({ teamId: TEAM, playerId: PLAYER, section: 'shared', body: 'Nice' });
    expect(mockRevalidatePath.mock.calls).toEqual([[GOALS_PAGE], [ROSTER_PAGE]]);
  });

  it('should refresh the personal goals page and the team pages it was made on', async () => {
    await createPersonalGoalAction({ teamId: TEAM, playerId: PLAYER, playerUserId: 'u2', title: 'Run faster' });
    expect(mockRevalidatePath.mock.calls).toEqual([[PERSONAL_GOALS_PAGE], [GOALS_PAGE], [ROSTER_PAGE]]);
  });

  it('should refresh only the personal goals page for a personal goal write from it', async () => {
    await setPersonalGoalsHiddenAction({ playerUserId: 'u2', teamId: TEAM, hidden: true });
    expect(mockRevalidatePath.mock.calls).toEqual([[PERSONAL_GOALS_PAGE]]);
  });

  it('should restore a season goal as the signed-in user and refresh the Goals & notes and roster player pages', async () => {
    const input = { teamId: TEAM, playerId: PLAYER, goalId: 'g1' };
    await restoreSeasonGoalAction(input);
    expect(mockService).toHaveBeenCalledWith(expect.anything(), 'u1', input);
    expect(mockRevalidatePath.mock.calls).toEqual([[GOALS_PAGE], [ROSTER_PAGE]]);
  });

  it('should restore a personal goal and refresh the pages it shows on', async () => {
    const input = { teamId: TEAM, playerId: PLAYER, playerUserId: 'u2', goalId: 'g1' };
    await restorePersonalGoalAction(input);
    expect(mockService).toHaveBeenCalledWith(expect.anything(), 'u1', input);
    expect(mockRevalidatePath.mock.calls).toEqual([[PERSONAL_GOALS_PAGE], [GOALS_PAGE], [ROSTER_PAGE]]);
  });

  it('should refresh nothing when the service refuses a write', async () => {
    mockService.mockResolvedValue({ ok: false, code: 'forbidden', error: 'No.' });
    await createSeasonGoalAction({ teamId: TEAM, playerId: PLAYER, title: 'Hit .300' });
    await createPersonalGoalAction({ teamId: TEAM, playerId: PLAYER, playerUserId: 'u2', title: 'Run faster' });
    expect(mockRevalidatePath).not.toHaveBeenCalled();
  });
});
