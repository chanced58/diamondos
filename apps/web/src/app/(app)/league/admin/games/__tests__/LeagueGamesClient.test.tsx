/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { LeagueGameListItem } from '@/lib/services/league-games/league-games';
import { LeagueGamesClient } from '../LeagueGamesClient';

const mockRefresh = jest.fn();
jest.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: mockRefresh, push: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
jest.mock('@/app/(app)/games/[gameId]/actions', () => ({ startGameAction: jest.fn() }));
jest.mock('react-dom', () => ({
  ...jest.requireActual('react-dom'),
  useFormState: (_action: unknown, initial: unknown) => [initial, '/start'],
  useFormStatus: () => ({ pending: false }),
}));

const mockCreate = jest.fn();
const mockUpdate = jest.fn();
const mockCancel = jest.fn();
jest.mock('../actions', () => ({
  createLeagueGameAction: (...args: unknown[]) => mockCreate(...args),
  updateLeagueGameAction: (...args: unknown[]) => mockUpdate(...args),
  cancelLeagueGameAction: (...args: unknown[]) => mockCancel(...args),
}));

const LEAGUE = '11111111-1111-4111-8111-111111111111';
const HOME = '22222222-2222-4222-8222-222222222222';
const AWAY = '33333333-3333-4333-8333-333333333333';
const FIELD = '99999999-9999-4999-8999-999999999999';
const GAME = '66666666-6666-4666-8666-666666666666';
const SOMETHING_WRONG = 'Something went wrong. Please try again.';
const TYPE_A_VENUE = 'Type a venue name, or choose No venue.';

const game: LeagueGameListItem = {
  id: GAME,
  season: 'Spring 2027',
  scheduledAt: '2027-04-03T14:00:00.000Z',
  timeZone: 'America/Chicago',
  venueName: 'Memorial Park',
  fieldId: null,
  durationMinutes: 120,
  status: 'scheduled',
  home: { teamId: HOME, name: 'Hawks', gameId: null },
  away: { teamId: AWAY, name: 'Bears', gameId: null },
  homeRuns: null,
  awayRuns: null,
  hasManualResult: false,
  needsSettling: false,
};

function renderGames(games: LeagueGameListItem[] = [game]) {
  return render(
    <LeagueGamesClient
      leagueId={LEAGUE}
      season="Spring 2027"
      seasons={['Spring 2027']}
      fields={[{ id: FIELD, name: 'Riverside Park – Field 1' }]}
      isLeagueAdmin
      teams={[
        { id: HOME, name: 'Hawks' },
        { id: AWAY, name: 'Bears' },
      ]}
      games={games}
      unmatchedCount={0}
    />,
  );
}

const button = (name: RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement;

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(window, 'confirm').mockReturnValue(true);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

function openAddForm() {
  fireEvent.click(button(/^Add game$/));
  const form = screen.getAllByRole('button', { name: /^Add game$/ })[0].closest('form')!;
  const selects = within(form).getAllByRole('combobox');
  fireEvent.change(selects[0], { target: { value: HOME } });
  fireEvent.change(selects[1], { target: { value: AWAY } });
  fireEvent.change(form.querySelector('input[type="date"]')!, { target: { value: '2027-04-03' } });
  fireEvent.change(form.querySelector('input[type="time"]')!, { target: { value: '09:00' } });
  return form;
}

describe('LeagueGamesClient add game', () => {
  it('should show an error and let the admin try again when adding throws', async () => {
    mockCreate.mockRejectedValue(new Error('network'));
    renderGames([]);
    const form = openAddForm();
    fireEvent.submit(form);
    expect(await screen.findByText(SOMETHING_WRONG)).toBeTruthy();
    const add = within(form).getByRole<HTMLButtonElement>('button', { name: /^Add game$/ });
    expect(add.disabled).toBe(false);
  });

  it('should ask for a venue name when Other is chosen and left blank', () => {
    renderGames([]);
    const form = openAddForm();
    fireEvent.change(within(form).getByRole('combobox', { name: 'Venue' }), {
      target: { value: '__other__' },
    });
    const add = within(form).getByRole<HTMLButtonElement>('button', { name: /^Add game$/ });
    expect(add.disabled).toBe(true);
    expect(within(form).getByText(TYPE_A_VENUE)).toBeTruthy();

    fireEvent.change(within(form).getByRole('textbox', { name: 'Venue name' }), {
      target: { value: '  ' },
    });
    expect(add.disabled).toBe(true);
    fireEvent.change(within(form).getByRole('textbox', { name: 'Venue name' }), {
      target: { value: 'Memorial Park' },
    });
    expect(add.disabled).toBe(false);
  });
});

describe('LeagueGamesClient edit and cancel', () => {
  it('should not clear a typed venue that was blanked, and clear it only for No venue', async () => {
    mockUpdate.mockResolvedValue(null);
    renderGames();
    fireEvent.click(button(/^Edit time\/venue$/));
    fireEvent.change(screen.getByRole('textbox', { name: 'Venue name' }), {
      target: { value: '' },
    });
    expect(button(/^Save$/).disabled).toBe(true);
    expect(screen.getByText(TYPE_A_VENUE)).toBeTruthy();

    fireEvent.change(screen.getByRole('combobox', { name: 'Venue' }), { target: { value: '' } });
    expect(button(/^Save$/).disabled).toBe(false);
    fireEvent.click(button(/^Save$/));
    await waitFor(() => expect(mockUpdate).toHaveBeenCalled());
    expect(mockUpdate.mock.calls[0][0]).toMatchObject({ fieldId: null, venueName: null });
  });

  it('should show an error when saving an edit throws', async () => {
    mockUpdate.mockRejectedValue(new Error('network'));
    renderGames();
    fireEvent.click(button(/^Edit time\/venue$/));
    fireEvent.click(button(/^Save$/));
    expect(await screen.findByText(SOMETHING_WRONG)).toBeTruthy();
    expect(button(/^Save$/).disabled).toBe(false);
  });

  it('should show an error when cancelling throws', async () => {
    mockCancel.mockRejectedValue(new Error('network'));
    renderGames();
    fireEvent.click(button(/^Cancel$/));
    expect(await screen.findByText(SOMETHING_WRONG)).toBeTruthy();
    expect(button(/^Cancel$/).disabled).toBe(false);
  });
});
