'use client';

import type { JSX } from 'react';
import { useState } from 'react';
import type { UpdateHistoricalLeaguePlayerInput } from '@baseball/shared';
import { updateHistoryPlayer } from '../actions';
import { Field, POSITIONS, type Position } from '../player-form-fields';
import type { HistoryTabProps } from './types';

const INPUT = 'w-full text-sm border border-gray-300 rounded-lg px-3 py-2';
const HANDS = [['right', 'Right'], ['left', 'Left'], ['switch', 'Switch']] as const;
type Hand = typeof HANDS[number][0];

/** The blank-or-value text of a nullable field, as the form holds it. */
function text(value: string | number | null): string {
  return value == null ? '' : String(value);
}

export function DetailsTab({ leagueId, details, onDone }: HistoryTabProps): JSX.Element {
  const [firstName, setFirstName] = useState(details.firstName);
  const [lastName, setLastName] = useState(details.lastName);
  const [jersey, setJersey] = useState(text(details.jerseyNumber));
  const [position, setPosition] = useState(text(details.primaryPosition));
  const [bats, setBats] = useState(text(details.bats));
  const [throws, setThrows] = useState(text(details.throws));
  const [dob, setDob] = useState(text(details.dateOfBirth));
  const [gradYear, setGradYear] = useState(text(details.graduationYear));
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  // Only the fields that differ from what was loaded are sent.
  const changes: Partial<UpdateHistoricalLeaguePlayerInput> = {};
  if (firstName !== details.firstName) changes.firstName = firstName;
  if (lastName !== details.lastName) changes.lastName = lastName;
  if (jersey !== text(details.jerseyNumber)) changes.jerseyNumber = jersey === '' ? null : Number(jersey);
  if (position !== text(details.primaryPosition)) changes.primaryPosition = (position || null) as Position | null;
  if (bats !== text(details.bats)) changes.bats = (bats || null) as Hand | null;
  if (throws !== text(details.throws)) changes.throws = (throws || null) as Hand | null;
  if (dob !== text(details.dateOfBirth)) changes.dateOfBirth = dob || null;
  if (gradYear !== text(details.graduationYear)) changes.graduationYear = gradYear === '' ? null : Number(gradYear);
  const changed = Object.keys(changes).length > 0;
  // An imported record may lack a name part (a first-name-only "Bob"), so a
  // name is checked only once it is changed: other edits keep it as imported.
  const firstNameBlank = 'firstName' in changes && firstName.trim() === '';
  const lastNameBlank = 'lastName' in changes && lastName.trim() === '';
  const valid = !firstNameBlank && !lastNameBlank;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!changed || !valid) return;
    setSaving(true);
    setErr(null);
    try {
      const res = await updateHistoryPlayer({ leagueId, playerId: details.playerId, ...changes });
      if (!res.ok) {
        setErr(res.message);
        return;
      }
      onDone(res.data.note);
    } catch (error) {
      console.error('DetailsTab save failed', { leagueId, playerId: details.playerId, error });
      setErr('Unable to save right now. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      {err && (
        <div className="bg-red-50 border border-red-200 text-red-700 text-sm rounded px-3 py-2">{err}</div>
      )}
      <div className="grid grid-cols-2 gap-3">
        <div>
          <Field label="First name *">
            <input
              value={firstName}
              onChange={(e) => setFirstName(e.target.value)}
              aria-invalid={firstNameBlank}
              aria-describedby={firstNameBlank ? 'history-details-first-name-error' : undefined}
              className={INPUT}
            />
          </Field>
          {firstNameBlank && (
            <p id="history-details-first-name-error" className="text-xs text-red-700 mt-1">
              Enter a first name.
            </p>
          )}
        </div>
        <div>
          <Field label="Last name *">
            <input
              value={lastName}
              onChange={(e) => setLastName(e.target.value)}
              aria-invalid={lastNameBlank}
              aria-describedby={lastNameBlank ? 'history-details-last-name-error' : undefined}
              className={INPUT}
            />
          </Field>
          {lastNameBlank && (
            <p id="history-details-last-name-error" className="text-xs text-red-700 mt-1">
              Enter a last name.
            </p>
          )}
        </div>
        <Field label="Jersey #">
          <input type="number" min={0} max={99} value={jersey} onChange={(e) => setJersey(e.target.value)} className={INPUT} />
        </Field>
        <Field label="Primary position">
          <select value={position} onChange={(e) => setPosition(e.target.value)} className={INPUT}>
            <option value="">—</option>
            {POSITIONS.map((p) => <option key={p} value={p}>{p.replace(/_/g, ' ')}</option>)}
          </select>
        </Field>
        <Field label="Bats">
          <select value={bats} onChange={(e) => setBats(e.target.value)} className={INPUT}>
            <option value="">—</option>
            {HANDS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </Field>
        <Field label="Throws">
          <select value={throws} onChange={(e) => setThrows(e.target.value)} className={INPUT}>
            <option value="">—</option>
            {HANDS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </Field>
        <Field label="Date of birth">
          <input type="date" value={dob} onChange={(e) => setDob(e.target.value)} className={INPUT} />
        </Field>
        <Field label="Graduation year">
          <input type="number" min={1900} max={2100} value={gradYear} onChange={(e) => setGradYear(e.target.value)} className={INPUT} />
        </Field>
      </div>
      <div className="flex justify-end pt-2">
        <button
          type="submit"
          disabled={saving || !changed || !valid}
          className="text-sm font-medium bg-brand-700 text-white px-4 py-2 rounded-lg hover:bg-brand-800 disabled:opacity-50"
        >
          {saving ? 'Saving…' : 'Save'}
        </button>
      </div>
    </form>
  );
}
