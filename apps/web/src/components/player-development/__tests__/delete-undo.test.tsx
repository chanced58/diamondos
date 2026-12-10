/** @jest-environment jsdom */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { PersonalGoal, PlayerDevelopment, PlayerNote, SeasonGoal } from '@baseball/shared';
import { NotesThread } from '../NotesThread';
import { PersonalGoalsCard } from '../PersonalGoalsCard';
import { SeasonGoalsCard } from '../SeasonGoalsCard';

const mockDeleteNote = jest.fn();
const mockCreateNote = jest.fn();
const mockDeleteGoal = jest.fn();
const mockRestoreGoal = jest.fn();
const mockCreateGoal = jest.fn();
const mockDeletePersonalGoal = jest.fn();
const mockRestorePersonalGoal = jest.fn();
const mockCreatePersonalGoal = jest.fn();
jest.mock('@/app/(app)/teams/[teamId]/roster/[playerId]/development-actions', () => ({
  createNoteAction: (...args: unknown[]) => mockCreateNote(...args),
  updateNoteAction: jest.fn(),
  listNotesAction: jest.fn(),
  deleteNoteAction: (...args: unknown[]) => mockDeleteNote(...args),
  createSeasonGoalAction: (...args: unknown[]) => mockCreateGoal(...args),
  updateSeasonGoalAction: jest.fn(),
  moveSeasonGoalAction: jest.fn(),
  deleteSeasonGoalAction: (...args: unknown[]) => mockDeleteGoal(...args),
  restoreSeasonGoalAction: (...args: unknown[]) => mockRestoreGoal(...args),
  createPersonalGoalAction: (...args: unknown[]) => mockCreatePersonalGoal(...args),
  updatePersonalGoalAction: jest.fn(),
  deletePersonalGoalAction: (...args: unknown[]) => mockDeletePersonalGoal(...args),
  restorePersonalGoalAction: (...args: unknown[]) => mockRestorePersonalGoal(...args),
  setPersonalGoalsHiddenAction: jest.fn(),
}));

const TEAM_ID = '11111111-1111-4111-8111-111111111111';
const PLAYER_ID = '22222222-2222-4222-8222-222222222222';
const SEASON_ID = '33333333-3333-4333-8333-333333333333';

const note = (overrides: Partial<PlayerNote> = {}): PlayerNote => ({
  id: '66666666-6666-4666-8666-666666666666', section: 'shared', body: 'Great hustle', authorName: 'Dana Lee',
  authorRole: 'parent', seasonGoalId: null, personalGoalId: null, createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z', canEdit: true, canDelete: true, ...overrides,
});

const goal = (overrides: Partial<SeasonGoal> = {}): SeasonGoal => ({
  id: '55555555-5555-4555-8555-555555555555', title: 'Clean DP feeds', details: null, category: 'fielding_catching',
  metric: null, targetValue: null, status: 'active', createdByRole: 'coach', createdByName: 'Coach Alvarez',
  updatedAt: '2026-12-01T10:00:00.000Z', progress: null, canEdit: true, canDelete: true, ...overrides,
});

const showNote = (shown: PlayerNote) =>
  render(
    <NotesThread
      teamId={TEAM_ID} playerId={PLAYER_ID} section="shared" page={{ notes: [shown], nextCursor: null }}
      canPost={false} goals={[]} onChanged={jest.fn().mockResolvedValue(undefined)}
    />,
  );

const showGoal = (shown: SeasonGoal, isCoach: boolean) =>
  render(
    <SeasonGoalsCard
      teamId={TEAM_ID} playerId={PLAYER_ID} seasonId={SEASON_ID} goals={[shown]} canAdd isCoach={isCoach}
      onChanged={jest.fn().mockResolvedValue(undefined)}
    />,
  );

let confirmSpy: jest.SpyInstance;

/** Lets the delete's follow-up (refresh, then any Undo offer) finish before asserting there is no Undo. */
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));

beforeEach(() => {
  jest.clearAllMocks();
  mockDeleteNote.mockResolvedValue({ ok: true, data: { noteId: 'n' } });
  mockCreateNote.mockResolvedValue({ ok: true, data: { noteId: 'n2' } });
  mockDeleteGoal.mockResolvedValue({ ok: true, data: {} });
  mockRestoreGoal.mockResolvedValue({ ok: true, data: {} });
  mockDeletePersonalGoal.mockResolvedValue({ ok: true, data: {} });
  mockRestorePersonalGoal.mockResolvedValue({ ok: true, data: {} });
  confirmSpy = jest.spyOn(window, 'confirm').mockReturnValue(true);
});

afterEach(() => confirmSpy.mockRestore());

describe('deleting a note', () => {
  it('should offer Undo, without asking first, when the deleter wrote the note', async () => {
    showNote(note({ canEdit: true }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(await screen.findByRole('button', { name: 'Undo' })).toBeTruthy();
    expect(confirmSpy).not.toHaveBeenCalled();
  });

  it('should ask first and offer no Undo when a head coach deletes someone else’s note', async () => {
    showNote(note({ canEdit: false }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(mockDeleteNote).toHaveBeenCalled());
    await settle();
    expect(confirmSpy).toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
  });

  it('should leave someone else’s note alone when the confirm is cancelled', () => {
    confirmSpy.mockReturnValue(false);
    showNote(note({ canEdit: false }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(mockDeleteNote).not.toHaveBeenCalled();
  });
});

describe('undoing a note delete', () => {
  const GOAL_ID = '55555555-5555-4555-8555-555555555555';
  const showWithGoals = (shown: PlayerNote, goals: Array<{ value: string; label: string }>) =>
    render(
      <NotesThread
        teamId={TEAM_ID} playerId={PLAYER_ID} section="shared" page={{ notes: [shown], nextCursor: null }}
        canPost={false} goals={goals} onChanged={jest.fn().mockResolvedValue(undefined)}
      />,
    );

  it('should post the note again on its goal while the goal is still there', async () => {
    showWithGoals(note({ seasonGoalId: GOAL_ID }), [{ value: `season:${GOAL_ID}`, label: 'Clean DP feeds' }]);
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));

    await waitFor(() => expect(mockCreateNote).toHaveBeenCalledWith(expect.objectContaining({ seasonGoalId: GOAL_ID })));
  });

  it('should keep the link to a live goal of another season, which this season’s list doesn’t show', async () => {
    showWithGoals(note({ seasonGoalId: GOAL_ID }), []);
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));

    await waitFor(() => expect(mockCreateNote).toHaveBeenCalledTimes(1));
    expect(mockCreateNote).toHaveBeenCalledWith(expect.objectContaining({ seasonGoalId: GOAL_ID }));
  });

  it('should post the note again unattached when its goal was deleted, so Undo still works', async () => {
    mockCreateNote
      .mockResolvedValueOnce({ ok: false, code: 'invalid', error: 'That goal does not belong to this player.' })
      .mockResolvedValueOnce({ ok: true, data: { noteId: 'n2' } });
    showWithGoals(note({ seasonGoalId: GOAL_ID }), []);
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));

    await waitFor(() => expect(mockCreateNote).toHaveBeenCalledTimes(2));
    expect(mockCreateNote.mock.calls[0][0]).toMatchObject({ seasonGoalId: GOAL_ID });
    expect(mockCreateNote.mock.calls[1][0]).toMatchObject({ body: 'Great hustle', seasonGoalId: null, personalGoalId: null });
    expect(screen.queryByText('That goal does not belong to this player.')).toBeNull();
  });

  it('should not retry when the post fails for another reason, and show why', async () => {
    mockCreateNote.mockResolvedValue({ ok: false, code: 'forbidden', error: 'You can not add notes for this player.' });
    showWithGoals(note({ seasonGoalId: GOAL_ID }), []);
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));

    expect(await screen.findByText('You can not add notes for this player.')).toBeTruthy();
    expect(mockCreateNote).toHaveBeenCalledTimes(1);
  });
});

describe('deleting a season goal', () => {
  it('should offer Undo when a coach deletes a coach goal', async () => {
    showGoal(goal({ createdByRole: 'coach' }), true);
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(await screen.findByRole('button', { name: 'Undo' })).toBeTruthy();
    expect(confirmSpy).not.toHaveBeenCalled();
  });

  it('should offer Undo when the player deletes their own goal', async () => {
    showGoal(goal({ createdByRole: 'player' }), false);
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(await screen.findByRole('button', { name: 'Undo' })).toBeTruthy();
  });

  it('should ask first and offer no Undo when a coach deletes a player’s goal', async () => {
    showGoal(goal({ createdByRole: 'player' }), true);
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(mockDeleteGoal).toHaveBeenCalled());
    await settle();
    expect(confirmSpy).toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
  });

  it('should leave a player’s goal alone when the coach cancels the confirm', () => {
    confirmSpy.mockReturnValue(false);
    showGoal(goal({ createdByRole: 'player' }), true);
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(mockDeleteGoal).not.toHaveBeenCalled();
  });
});

describe('undoing a goal delete', () => {
  const PLAYER_USER_ID = '44444444-4444-4444-8444-444444444444';
  const personalGoal = (overrides: Partial<PersonalGoal> = {}): PersonalGoal => ({
    id: '77777777-7777-4777-8777-777777777777', title: 'Run a 6.8 sixty', details: null, targetDate: null,
    status: 'achieved', updatedAt: '2026-12-01T10:00:00.000Z', canEdit: true, ...overrides,
  });
  const personalData = (goals: PersonalGoal[]): PlayerDevelopment['personalGoals'] => ({
    state: 'shown', goals, canAdd: true, canHide: true, hidden: false,
  });

  it('should restore the season goal itself, keeping its id, rather than create a new one', async () => {
    const deleted = goal({ status: 'achieved' });
    showGoal(deleted, true);
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));

    await waitFor(() =>
      expect(mockRestoreGoal).toHaveBeenCalledWith({ teamId: TEAM_ID, playerId: PLAYER_ID, goalId: deleted.id }),
    );
    expect(mockCreateGoal).not.toHaveBeenCalled();
  });

  it('should restore the personal goal itself, keeping its id, rather than create a new one', async () => {
    const deleted = personalGoal();
    render(
      <PersonalGoalsCard
        firstName="Sam" playerUserId={PLAYER_USER_ID} scope={{ teamId: TEAM_ID, playerId: PLAYER_ID }}
        data={personalData([deleted])} onChanged={jest.fn().mockResolvedValue(undefined)}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));

    await waitFor(() =>
      expect(mockRestorePersonalGoal).toHaveBeenCalledWith({
        teamId: TEAM_ID, playerId: PLAYER_ID, playerUserId: PLAYER_USER_ID, goalId: deleted.id,
      }),
    );
    expect(mockCreatePersonalGoal).not.toHaveBeenCalled();
  });

  it('should show why when the goal can no longer be restored', async () => {
    mockRestoreGoal.mockResolvedValue({ ok: false, code: 'not_found', error: 'This goal can no longer be restored.' });
    showGoal(goal(), true);
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));

    expect(await screen.findByText('This goal can no longer be restored.')).toBeTruthy();
  });
});
