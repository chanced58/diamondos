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

function renderInForm(defaultValue?: string) {
  render(
    <form aria-label="venue form">
      <AddressAutocomplete name="venue" placeholder="Search" defaultValue={defaultValue} />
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
  it('should forget a picked place once the address is typed over', () => {
    const values = renderInForm();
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
