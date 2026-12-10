/** @jest-environment jsdom */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { PlayerNote, SeasonGoal } from '@baseball/shared';
import { NotesThread } from '../NotesThread';
import { SeasonGoalsCard } from '../SeasonGoalsCard';

const mockDeleteNote = jest.fn();
const mockDeleteGoal = jest.fn();
jest.mock('@/app/(app)/teams/[teamId]/roster/[playerId]/development-actions', () => ({
  createNoteAction: jest.fn(),
  updateNoteAction: jest.fn(),
  listNotesAction: jest.fn(),
  deleteNoteAction: (...args: unknown[]) => mockDeleteNote(...args),
  createSeasonGoalAction: jest.fn(),
  updateSeasonGoalAction: jest.fn(),
  moveSeasonGoalAction: jest.fn(),
  deleteSeasonGoalAction: (...args: unknown[]) => mockDeleteGoal(...args),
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
  mockDeleteGoal.mockResolvedValue({ ok: true, data: {} });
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
