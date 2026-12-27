/** @jest-environment jsdom */
import type { ReactNode } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { EditGameForm } from '../EditGameForm';
import { gameFormFieldsFromFormData } from '@/lib/services/games/game-form-data';
import { updateGame } from '@/lib/services/games/update-game';
import { fakeDb } from '@/lib/services/__tests__/fake-db';

jest.mock('../actions', () => ({ updateGameAction: jest.fn() }));
jest.mock('react-dom', () => ({
  ...jest.requireActual('react-dom'),
  // A string action: React 18's DOM warns on a function form action outside Next.
  useFormState: (_action: unknown, initial: unknown) => [initial, '/edit'],
  useFormStatus: () => ({ pending: false }),
}));
jest.mock('@/lib/games/tournament-opponent-team', () => ({ ensureTournamentOpponentTeam: jest.fn() }));

const mockAutocomplete: { onLoad?: (autocomplete: unknown) => void; onPlaceChanged?: () => void } = {};
jest.mock('@react-google-maps/api', () => ({
  useJsApiLoader: () => ({ isLoaded: true, loadError: undefined }),
  Autocomplete: ({
    children,
    onLoad,
    onPlaceChanged,
  }: {
    children: ReactNode;
    onLoad: (autocomplete: unknown) => void;
    onPlaceChanged: () => void;
  }) => {
    mockAutocomplete.onLoad = onLoad;
    mockAutocomplete.onPlaceChanged = onPlaceChanged;
    return <>{children}</>;
  },
}));

const TEAM = '11111111-1111-4111-8111-111111111111';
const GAME = '22222222-2222-4222-8222-222222222222';

function renderForm() {
  const { container } = render(
    <EditGameForm
      gameId={GAME}
      defaultOpponent="Eagles"
      defaultOpponentTeamId=""
      defaultDate="2026-10-22"
      defaultTime="18:00"
      scheduledAt="2026-10-22T23:00:00.000Z"
      timeZone="America/Chicago"
      defaultLocationType="home"
      defaultNeutralHomeTeam=""
      defaultVenue="Wrigley"
      savedPlace={{ address: '1060 W Addison St, Chicago', latitude: 41.948, longitude: -87.655, placeId: 'place-wrigley' }}
      defaultNotes=""
      onCancel={() => undefined}
    />,
  );
  return container.querySelector('form') as HTMLFormElement;
}

/** Saves the form as the server action does, returning the games row update. */
async function save(form: HTMLFormElement) {
  const { db, calls } = fakeDb({
    'team_members.select': { data: { role: 'head_coach' } },
    'games.select': {
      data: {
        team_id: TEAM,
        status: 'scheduled',
        time_zone: 'America/Chicago',
        tournament_id: null,
        latitude: 41.948,
        longitude: -87.655,
      },
    },
  });
  const result = await updateGame(db, 'coach', { gameId: GAME, ...gameFormFieldsFromFormData(new FormData(form)) });
  expect(result).toEqual({ ok: true, data: { gameId: GAME } });
  return calls.find((call) => call.table === 'games' && call.op === 'update')?.payload;
}

const venueSearch = () => screen.getByPlaceholderText('e.g. Riverside Baseball Complex');

describe('EditGameForm venue', () => {
  it("should keep the game's saved address, coordinates and place when the venue is untouched", async () => {
    const update = await save(renderForm());
    expect(update).toMatchObject({
      venue_name: 'Wrigley',
      address: '1060 W Addison St, Chicago',
      latitude: 41.948,
      longitude: -87.655,
      place_id: 'place-wrigley',
      time_zone: 'America/Chicago',
      // 18:00 CDT, as saved.
      scheduled_at: '2026-10-22T23:00:00.000Z',
    });
  });

  it('should keep the saved place when only the venue label is edited', async () => {
    const form = renderForm();
    fireEvent.change(venueSearch(), { target: { value: 'Wrigley – Field 2' } });
    expect(await save(form)).toMatchObject({
      venue_name: 'Wrigley – Field 2',
      address: '1060 W Addison St, Chicago',
      place_id: 'place-wrigley',
    });
  });

  it('should keep the saved place when Enter is pressed on a typed label', async () => {
    const form = renderForm();
    fireEvent.change(venueSearch(), { target: { value: 'Wrigley – Field 2' } });
    // Enter with no suggestion chosen: Places returns only the typed name.
    act(() => {
      mockAutocomplete.onLoad?.({ getPlace: () => ({ name: 'Wrigley – Field 2' }) });
      mockAutocomplete.onPlaceChanged?.();
    });
    expect(await save(form)).toMatchObject({
      venue_name: 'Wrigley – Field 2',
      address: '1060 W Addison St, Chicago',
      latitude: 41.948,
      longitude: -87.655,
      place_id: 'place-wrigley',
    });
  });

  it('should replace all of them when a new place is picked', async () => {
    const form = renderForm();
    act(() => {
      mockAutocomplete.onLoad?.({
        getPlace: () => ({
          name: 'Riverside Park',
          formatted_address: '1 River Rd, Boise',
          place_id: 'place-riverside',
          geometry: { location: { lat: () => 43.6, lng: () => -116.2 } },
        }),
      });
      mockAutocomplete.onPlaceChanged?.();
    });
    expect(await save(form)).toMatchObject({
      venue_name: 'Riverside Park',
      address: '1 River Rd, Boise',
      latitude: 43.6,
      longitude: -116.2,
      place_id: 'place-riverside',
      // The typed time is game-local at the new venue: 18:00 MDT.
      time_zone: 'America/Boise',
      scheduled_at: '2026-10-23T00:00:00.000Z',
    });
  });

  it('should clear all of them when the venue is cleared', async () => {
    const form = renderForm();
    fireEvent.change(venueSearch(), { target: { value: '' } });
    expect(await save(form)).toMatchObject({
      venue_name: null,
      address: null,
      latitude: null,
      longitude: null,
      place_id: null,
      // With no coordinates the game keeps its saved zone.
      time_zone: 'America/Chicago',
      scheduled_at: '2026-10-22T23:00:00.000Z',
    });
  });
});

describe('EditGameForm notify team', () => {
  it('should offer to tell the team, off until the coach asks', () => {
    renderForm();
    expect((screen.getByRole('checkbox', { name: /Notify team/ }) as HTMLInputElement).checked).toBe(false);
  });
});
