'use client';
import type { JSX } from 'react';

import { useEffect, useState } from 'react';
import { useFormState, useFormStatus } from 'react-dom';
import { utcToZonedDateTime } from '@baseball/shared';
import { updateGameAction } from './actions';
import { AddressAutocomplete, type SavedPlace } from '@/components/maps/AddressAutocomplete';
import { BrowserTimeZoneInput } from '@/components/game/BrowserTimeZoneInput';

function SubmitButton() {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className="bg-brand-700 text-white font-semibold px-6 py-2.5 rounded-lg hover:bg-brand-800 disabled:opacity-50 transition-colors"
    >
      {pending ? 'Saving...' : 'Save changes'}
    </button>
  );
}

const inputClass =
  'w-full border border-gray-300 rounded-lg px-3 py-2.5 text-gray-900 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-brand-500 focus:border-transparent';

const selectClass =
  'w-full border border-gray-300 rounded-lg px-3 py-2.5 text-gray-900 bg-white focus:outline-none focus:ring-2 focus:ring-brand-500 focus:border-transparent';

type OpponentTeamOption = {
  id: string;
  name: string;
  city: string | null;
};

type Props = {
  gameId: string;
  defaultOpponent: string;
  defaultOpponentTeamId: string;
  defaultDate: string;   // YYYY-MM-DD
  defaultTime: string;   // HH:MM
  scheduledAt: string;
  /** The game's saved zone; null for games saved before zones were recorded. */
  timeZone: string | null;
  defaultLocationType: string;
  defaultNeutralHomeTeam: string;
  defaultVenue: string;
  /** The game's saved address and coordinates, kept unless the venue changes. */
  savedPlace: SavedPlace;
  defaultNotes: string;
  opponentTeams?: OpponentTeamOption[];
  onCancel: () => void;
};

export function EditGameForm({
  gameId,
  defaultOpponent,
  defaultOpponentTeamId,
  defaultDate,
  defaultTime,
  scheduledAt,
  timeZone,
  defaultLocationType,
  defaultNeutralHomeTeam,
  defaultVenue,
  savedPlace,
  defaultNotes,
  opponentTeams = [],
  onCancel,
}: Props): JSX.Element | null {
  const [error, formAction] = useFormState(updateGameAction, null);
  const [locationType, setLocationType] = useState(defaultLocationType);
  const [selectedOpponentTeamId, setSelectedOpponentTeamId] = useState(defaultOpponentTeamId);
  const [opponentName, setOpponentName] = useState(defaultOpponent);
  const [date, setDate] = useState(defaultDate);
  const [time, setTime] = useState(defaultTime);

  // A game with no saved zone was prefilled on the (UTC) server, but the save
  // will read the fields in this browser's zone. Re-derive them here so an
  // unchanged save keeps the same start time.
  useEffect(() => {
    if (timeZone) return;
    const local = utcToZonedDateTime(scheduledAt, Intl.DateTimeFormat().resolvedOptions().timeZone);
    setDate(local.date);
    setTime(local.time);
  }, [scheduledAt, timeZone]);
  // Pre-check the TBD toggle when the existing game has no opponent set,
  // so the editor reflects the current state without forcing the coach to re-toggle.
  const [opponentTbd, setOpponentTbd] = useState(!defaultOpponent);

  function handleOpponentTeamChange(e: React.ChangeEvent<HTMLSelectElement>) {
    const id = e.target.value;
    setSelectedOpponentTeamId(id);
    if (id) {
      const team = opponentTeams.find((t) => t.id === id);
      if (team) setOpponentName(team.name);
    }
  }

  function handleTbdToggle(checked: boolean) {
    setOpponentTbd(checked);
    if (checked) {
      setSelectedOpponentTeamId('');
      setOpponentName('');
    }
  }

  return (
    <form action={formAction} className="space-y-5">
      <input type="hidden" name="gameId" value={gameId} />
      <input type="hidden" name="opponentTeamId" value={selectedOpponentTeamId} />
      <input type="hidden" name="opponentTbd" value={opponentTbd ? 'on' : ''} />
      <BrowserTimeZoneInput />

      {/* TBD opponent toggle — for playoff brackets where the opponent isn't decided yet */}
      <div className="bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
        <label className="flex items-center gap-2.5 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={opponentTbd}
            onChange={(e) => handleTbdToggle(e.target.checked)}
            className="rounded border-amber-400 text-amber-600 focus:ring-amber-500"
          />
          <div>
            <p className="text-sm font-medium text-amber-900">Opponent TBD (playoff bracket)</p>
            <p className="text-xs text-amber-700">Schedule the slot now, set the opponent once it&apos;s decided.</p>
          </div>
        </label>
      </div>

      {/* Opponent team selection */}
      {!opponentTbd && opponentTeams.length > 0 && (
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">
            Select Opponent Team
          </label>
          <select
            value={selectedOpponentTeamId}
            onChange={handleOpponentTeamChange}
            className={selectClass}
          >
            <option value="">Type name below instead...</option>
            {opponentTeams.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}{t.city ? ` — ${t.city}` : ''}
              </option>
            ))}
          </select>
          <p className="text-xs text-gray-400 mt-1">
            Select a known opponent team, or type a name below for a new opponent.
          </p>
        </div>
      )}

      {/* Opponent name */}
      {!opponentTbd && (
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">
            Opponent {!selectedOpponentTeamId && <span className="text-red-500">*</span>}
          </label>
          <input
            type="text"
            name="opponent"
            required
            value={opponentName}
            onChange={(e) => {
              setOpponentName(e.target.value);
              if (selectedOpponentTeamId) setSelectedOpponentTeamId('');
            }}
            placeholder="e.g. Central High School"
            className={inputClass}
          />
        </div>
      )}

      {/* Date + Time */}
      <div className="grid grid-cols-2 gap-4">
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">
            Date <span className="text-red-500">*</span>
          </label>
          <input type="date" name="date" required value={date} onChange={(e) => setDate(e.target.value)} className={inputClass} />
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">Time</label>
          <input type="time" name="time" value={time} onChange={(e) => setTime(e.target.value)} className={inputClass} />
        </div>
      </div>

      {/* Location type */}
      <div>
        <label className="block text-sm font-medium text-gray-700 mb-1">Location</label>
        <select
          name="locationType"
          value={locationType}
          onChange={(e) => setLocationType(e.target.value)}
          className={selectClass}
        >
          <option value="home">Home</option>
          <option value="away">Away</option>
          <option value="neutral">Neutral site</option>
        </select>
      </div>

      {/* Neutral site — home team designation */}
      {locationType === 'neutral' && (
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">Home team</label>
          <select name="neutralHomeTeam" defaultValue={defaultNeutralHomeTeam || 'us'} className={selectClass}>
            <option value="us">Us</option>
            <option value="opponent">Opponent</option>
          </select>
          <p className="text-xs text-gray-400 mt-1">
            The home team bats in the bottom of each inning.
          </p>
        </div>
      )}

      {/* Venue */}
      <div>
        <label className="block text-sm font-medium text-gray-700 mb-1">Venue / Field</label>
        <AddressAutocomplete
          name="venue"
          defaultValue={defaultVenue}
          defaultPlace={savedPlace}
          placeholder="e.g. Riverside Baseball Complex"
        />
      </div>

      {/* Notes */}
      <div>
        <label className="block text-sm font-medium text-gray-700 mb-1">Notes</label>
        <textarea
          name="notes"
          rows={3}
          defaultValue={defaultNotes}
          placeholder="Any additional notes for the team..."
          className={inputClass}
        />
      </div>

      {/* Notify team */}
      <div className="border-t border-gray-100 pt-4">
        <label className="flex items-center gap-2.5 cursor-pointer select-none">
          <input
            type="checkbox"
            name="notifyTeam"
            className="rounded border-gray-300 text-brand-600 focus:ring-brand-500"
          />
          <div>
            <p className="text-sm font-medium text-gray-700">Notify team</p>
            <p className="text-xs text-gray-400">Post a new time or place to the announcements channel.</p>
          </div>
        </label>
      </div>

      {error && (
        <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
          {error}
        </p>
      )}

      <div className="flex items-center gap-3 justify-end">
        <button
          type="button"
          onClick={onCancel}
          className="text-sm text-gray-500 hover:text-gray-700 px-4 py-2.5 rounded-lg border border-gray-200 hover:border-gray-300 transition-colors"
        >
          Cancel
        </button>
        <SubmitButton />
      </div>
    </form>
  );
}
