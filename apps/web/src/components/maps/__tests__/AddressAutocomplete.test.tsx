/** @jest-environment jsdom */
import type { ReactNode } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { AddressAutocomplete, type SavedPlace } from '../AddressAutocomplete';

const mockLoader = { isLoaded: true, loadError: undefined as Error | undefined };
const mockAutocomplete: {
  onLoad?: (autocomplete: unknown) => void;
  onPlaceChanged?: () => void;
} = {};
jest.mock('@react-google-maps/api', () => ({
  useJsApiLoader: () => mockLoader,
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

const SAVED: SavedPlace = { address: '1 River Rd, Boise', latitude: 43.6, longitude: -116.2, placeId: 'place-a' };
const SAVED_VALUES = {
  venue_address: '1 River Rd, Boise',
  venue_latitude: '43.6',
  venue_longitude: '-116.2',
  venue_place_id: 'place-a',
};
const NO_PLACE = { venue_address: '', venue_latitude: '', venue_longitude: '', venue_place_id: '' };

function renderInForm(defaultValue?: string, forgetPlaceOnEdit?: boolean, defaultPlace?: SavedPlace) {
  render(
    <form aria-label="venue form">
      <AddressAutocomplete
        name="venue"
        placeholder="Search"
        defaultValue={defaultValue}
        defaultPlace={defaultPlace}
        forgetPlaceOnEdit={forgetPlaceOnEdit}
      />
    </form>,
  );
  return () =>
    Object.fromEntries(
      new FormData(screen.getByRole('form', { name: 'venue form' }) as HTMLFormElement),
    );
}

function pick(place: Record<string, unknown>) {
  act(() => {
    mockAutocomplete.onLoad?.({ getPlace: () => place });
    mockAutocomplete.onPlaceChanged?.();
  });
}

beforeEach(() => {
  mockLoader.isLoaded = true;
  mockLoader.loadError = undefined;
});

describe('AddressAutocomplete', () => {
  it('should keep a picked place when the venue label is edited', () => {
    const values = renderInForm();
    pick({
      name: 'Riverside Park',
      formatted_address: '1 River Rd, Boise',
      place_id: 'place-a',
      geometry: { location: { lat: () => 43.6, lng: () => -116.2 } },
    });
    fireEvent.change(screen.getByPlaceholderText('Search'), {
      target: { value: 'Riverside Park – Field 2' },
    });
    expect(values()).toEqual({
      venue: 'Riverside Park – Field 2',
      venue_address: '1 River Rd, Boise',
      venue_latitude: '43.6',
      venue_longitude: '-116.2',
      venue_place_id: 'place-a',
    });
  });

  it('should forget a picked place once the address is typed over, when asked to', () => {
    const values = renderInForm(undefined, true);
    pick({
      name: 'Riverside Park',
      formatted_address: '1 River Rd, Boise',
      place_id: 'place-a',
      geometry: { location: { lat: () => 43.6, lng: () => -116.2 } },
    });
    expect(values()).toMatchObject({
      venue_address: '1 River Rd, Boise',
      venue_place_id: 'place-a',
    });

    fireEvent.change(screen.getByPlaceholderText('Search'), { target: { value: '9 Elm St' } });
    expect(values()).toEqual({
      venue: '9 Elm St',
      venue_address: '',
      venue_latitude: '',
      venue_longitude: '',
      venue_place_id: '',
    });
  });

  it('should keep sending the saved address while address search loads', () => {
    mockLoader.isLoaded = false;
    const values = renderInForm('1 River Rd, Boise');
    expect(values()).toEqual({ venue: '1 River Rd, Boise', ...NO_PLACE });
  });

  it('should send a saved place unchanged until another is picked', () => {
    const values = renderInForm('Riverside Park', false, SAVED);
    expect(values()).toEqual({ venue: 'Riverside Park', ...SAVED_VALUES });

    pick({
      name: 'Wrigley',
      formatted_address: 'Chicago',
      place_id: 'place-b',
      geometry: { location: { lat: () => 41.9, lng: () => -87.6 } },
    });
    expect(values()).toEqual({
      venue: 'Wrigley',
      venue_address: 'Chicago',
      venue_latitude: '41.9',
      venue_longitude: '-87.6',
      venue_place_id: 'place-b',
    });
  });

  it('should send a saved place while address search loads', () => {
    mockLoader.isLoaded = false;
    const values = renderInForm('Riverside Park', false, SAVED);
    expect(values()).toEqual({ venue: 'Riverside Park', ...SAVED_VALUES });
  });

  it('should send a saved place when address search fails to load', () => {
    mockLoader.loadError = new Error('blocked');
    const values = renderInForm('Riverside Park', false, SAVED);
    expect(values()).toEqual({ venue: 'Riverside Park', ...SAVED_VALUES });

    fireEvent.change(screen.getByPlaceholderText('Search'), { target: { value: 'Riverside Park – Field 2' } });
    expect(values()).toEqual({ venue: 'Riverside Park – Field 2', ...SAVED_VALUES });
  });

  it('should forget a saved place once the address is typed over, when asked to', () => {
    mockLoader.loadError = new Error('blocked');
    const values = renderInForm('1 River Rd, Boise', true, SAVED);
    fireEvent.change(screen.getByPlaceholderText('Search'), { target: { value: '9 Elm St' } });
    expect(values()).toEqual({ venue: '9 Elm St', ...NO_PLACE });
  });

  // Pressing Enter on typed text, with no suggestion chosen, fires place_changed
  // with a result holding only that text as its name.
  it('should treat a name-only result as typing, keeping a saved place', () => {
    const values = renderInForm('Riverside Park', false, SAVED);
    fireEvent.change(screen.getByPlaceholderText('Search'), { target: { value: 'Riverside – Field 2' } });
    pick({ name: 'Riverside – Field 2' });
    expect(values()).toEqual({ venue: 'Riverside – Field 2', ...SAVED_VALUES });
  });

  it('should treat a name-only result as typing, forgetting the place when asked to', () => {
    const values = renderInForm('1 River Rd, Boise', true, SAVED);
    pick({ name: '2 Main St' });
    expect(values()).toEqual({ venue: '2 Main St', ...NO_PLACE });
  });
});
