/** @jest-environment jsdom */
import type { ReactNode } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { AddressAutocomplete } from '../AddressAutocomplete';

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

function renderInForm(defaultValue?: string, forgetPlaceOnEdit?: boolean) {
  render(
    <form aria-label="venue form">
      <AddressAutocomplete
        name="venue"
        placeholder="Search"
        defaultValue={defaultValue}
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
    expect(values()).toEqual({ venue: '1 River Rd, Boise' });
  });
});
