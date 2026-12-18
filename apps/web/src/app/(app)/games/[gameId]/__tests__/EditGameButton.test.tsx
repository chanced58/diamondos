/** @jest-environment jsdom */
import { fireEvent, render, screen } from '@testing-library/react';
import { EditGameButton } from '../GameDetailClient';

jest.mock('../actions', () => ({
  updateGameAction: jest.fn(),
  resetGameAction: jest.fn(),
  recalculateScoresAction: jest.fn(),
}));
jest.mock('react-dom', () => ({
  ...jest.requireActual('react-dom'),
  useFormState: (_action: unknown, initial: unknown) => [initial, '/edit'],
  useFormStatus: () => ({ pending: false }),
}));
jest.mock('@react-google-maps/api', () => ({
  useJsApiLoader: () => ({ isLoaded: false, loadError: undefined }),
  Autocomplete: () => null,
}));

const PROPS = {
  gameId: '22222222-2222-4222-8222-222222222222',
  opponentName: 'Eagles',
  opponentTeamId: '',
  opponentTeams: [],
  scheduledDate: '2026-10-22',
  scheduledTime: '18:00',
  scheduledAt: '2026-10-22T23:00:00.000Z',
  timeZone: 'America/Chicago',
  locationType: 'home',
  neutralHomeTeam: '',
  venueName: 'Wrigley',
  venuePlace: { address: null, latitude: null, longitude: null, placeId: null },
  notes: '',
  updatedAt: '2026-10-01T00:00:00.000Z',
};

const timeInput = () => document.querySelector('input[name="time"]') as HTMLInputElement | null;

describe('EditGameButton', () => {
  // The save redirects to this same page, which keeps the form mounted: left
  // open, it would hold the date and time as first shown, read in the zone
  // the save just recorded on the next save.
  it('should close the form once the game is saved', () => {
    const { rerender } = render(<EditGameButton {...PROPS} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit game' }));
    expect(timeInput()).not.toBeNull();

    rerender(<EditGameButton {...PROPS} scheduledTime="17:00" updatedAt="2026-10-02T00:00:00.000Z" />);
    expect(timeInput()).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Edit game' }));
    expect(timeInput()?.value).toBe('17:00');
  });

  it('should keep the form open while the game is unchanged', () => {
    const { rerender } = render(<EditGameButton {...PROPS} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit game' }));
    rerender(<EditGameButton {...PROPS} />);
    expect(timeInput()).not.toBeNull();
  });
});
