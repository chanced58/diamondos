/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { RemoveImportButton } from '../GameDetailClient';
import { removeGameImportAction } from '../actions';

const refresh = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh, push: jest.fn() }) }));
jest.mock('../actions', () => ({
  updateGameAction: jest.fn(),
  resetGameAction: jest.fn(),
  recalculateScoresAction: jest.fn(),
  removeGameImportAction: jest.fn(),
}));
jest.mock('@react-google-maps/api', () => ({
  useJsApiLoader: () => ({ isLoaded: false, loadError: undefined }),
  Autocomplete: () => null,
}));

const GAME_ID = '22222222-2222-4222-8222-222222222222';
const UPDATED_AT = '2026-06-14 20:01:02.123456+00';
const removeAction = removeGameImportAction as jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
  window.confirm = jest.fn(() => true);
});

describe('RemoveImportButton', () => {
  it('removes the import with the game as shown, then refreshes', async () => {
    removeAction.mockResolvedValue({ ok: true });
    render(<RemoveImportButton gameId={GAME_ID} updatedAt={UPDATED_AT} />);
    fireEvent.click(screen.getByRole('button', { name: 'Remove import' }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(removeAction).toHaveBeenCalledWith({ gameId: GAME_ID, expectedUpdatedAt: UPDATED_AT });
  });

  it('does nothing when the coach cancels', () => {
    window.confirm = jest.fn(() => false);
    render(<RemoveImportButton gameId={GAME_ID} updatedAt={UPDATED_AT} />);
    fireEvent.click(screen.getByRole('button', { name: 'Remove import' }));
    expect(removeAction).not.toHaveBeenCalled();
  });

  it('shows a refusal', async () => {
    removeAction.mockResolvedValue({ ok: false, error: 'This game has no GameChanger import.' });
    render(<RemoveImportButton gameId={GAME_ID} updatedAt={UPDATED_AT} />);
    fireEvent.click(screen.getByRole('button', { name: 'Remove import' }));
    expect(await screen.findByText('This game has no GameChanger import.')).toBeTruthy();
    expect(refresh).not.toHaveBeenCalled();
  });
});
