'use client';

import type { FormEvent, JSX } from 'react';
import { useState } from 'react';
import type { PlayingField } from '@/lib/services/playing-fields/playing-fields';
import { AddressAutocomplete } from '@/components/maps/AddressAutocomplete';
import { BrowserTimeZoneInput } from '@/components/game/BrowserTimeZoneInput';

/** What a field form submits: the input of the create or update service, minus the ids. */
export type FieldFormValues = Record<string, string | number | null>;

interface FieldFormProps {
  /** The field being edited; absent when adding one. */
  field?: PlayingField;
  /** Saves the values; resolves to an error message, or null when it worked. */
  onSubmit: (values: FieldFormValues) => Promise<string | null>;
  onDone: () => void;
}

const INPUT = 'w-full text-sm rounded-md border border-gray-200 bg-white px-2 py-1';
const BUTTON = 'text-xs font-medium px-2.5 py-1 rounded-md border border-gray-200 bg-white hover:bg-gray-50 disabled:opacity-50';
const PRIMARY = 'text-sm font-medium px-3 py-1.5 rounded-md bg-brand-700 text-white hover:bg-brand-600 disabled:opacity-50';

function text(form: FormData, key: string): string {
  const value = form.get(key);
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * The values a save sends. Adding sends only what was filled in (with the
 * browser's zone, used when the address has no coordinates). Editing sends
 * every detail: a blank clears it (null), and the location moves only when the
 * address changed, so an untouched address keeps its coordinates and zone.
 */
function toValues(form: FormData, field: PlayingField | undefined): FieldFormValues {
  const values: FieldFormValues = { name: text(form, 'name') };
  const parkName = text(form, 'parkName');
  const notes = text(form, 'notes');
  const typed = text(form, 'venue');
  const pickedAddress = text(form, 'venue_address');
  const latitude = Number(text(form, 'venue_latitude'));
  const longitude = Number(text(form, 'venue_longitude'));
  const placeId = text(form, 'venue_place_id');
  const hasCoordinates =
    text(form, 'venue_latitude') !== '' && text(form, 'venue_longitude') !== '' &&
    Number.isFinite(latitude) && Number.isFinite(longitude);
  const address = pickedAddress || typed;
  const browserTimeZone = text(form, 'browserTimeZone');

  if (!field) {
    if (parkName) values.parkName = parkName;
    if (notes) values.notes = notes;
    if (address) values.address = address;
    if (address && hasCoordinates) {
      values.latitude = latitude;
      values.longitude = longitude;
      if (placeId) values.placeId = placeId;
    }
    if (browserTimeZone) values.browserTimeZone = browserTimeZone;
    return values;
  }

  values.parkName = parkName || null;
  values.notes = notes || null;
  if (address !== (field.address ?? '')) {
    values.address = address || null;
    values.latitude = address && hasCoordinates ? latitude : null;
    values.longitude = address && hasCoordinates ? longitude : null;
    values.placeId = address && hasCoordinates && placeId ? placeId : null;
    // No browser zone: without picked coordinates a field keeps its zone, which games of
    // every league sharing it are in.
  }
  return values;
}

export function FieldForm({ field, onSubmit, onDone }: FieldFormProps): JSX.Element {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const values = toValues(new FormData(event.currentTarget), field);
    setPending(true);
    setError(null);
    try {
      const message = await onSubmit(values);
      if (message) {
        setError(message);
        return;
      }
      onDone();
    } catch (thrown) {
      console.error('[fields] save failed', thrown);
      setError('Something went wrong. Please try again.');
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={submit} className="rounded-lg border border-gray-200 bg-white p-4 space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-xs text-gray-600 space-y-1 block">
          Name
          <input name="name" required maxLength={100} defaultValue={field?.name ?? ''} placeholder="e.g. Field 2" className={INPUT} />
        </label>
        <label className="text-xs text-gray-600 space-y-1 block">
          Park (optional)
          <input name="parkName" maxLength={100} defaultValue={field?.parkName ?? ''} placeholder="e.g. Riverside Park" className={INPUT} />
        </label>
        <div className="text-xs text-gray-600 space-y-1 sm:col-span-2">
          <span className="block">Address</span>
          <AddressAutocomplete
            name="venue"
            placeholder="Search for the park or address"
            defaultValue={field?.address ?? ''}
            forgetPlaceOnEdit
          />
        </div>
        <label className="text-xs text-gray-600 space-y-1 block sm:col-span-2">
          Notes (optional)
          <textarea name="notes" rows={2} maxLength={500} defaultValue={field?.notes ?? ''} className={INPUT} />
        </label>
      </div>
      <BrowserTimeZoneInput />
      {error ? <p role="alert" className="text-sm text-red-600">{error}</p> : null}
      <div className="flex gap-2">
        <button type="submit" disabled={pending} className={PRIMARY}>
          {pending ? 'Saving…' : field ? 'Save field' : 'Add field'}
        </button>
        <button type="button" onClick={onDone} disabled={pending} className={BUTTON}>Cancel</button>
      </div>
    </form>
  );
}
