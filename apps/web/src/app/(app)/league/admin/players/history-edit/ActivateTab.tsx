'use client';

import type { JSX } from 'react';
import { useState } from 'react';
import { registerHistoricalLeaguePlayer } from '../actions';
import { Field, POSITIONS, type Position } from '../player-form-fields';
import type { HistoryTabProps } from './types';

const INPUT = 'w-full text-sm border border-gray-300 rounded-lg px-3 py-2';

type Props = HistoryTabProps & {
  teams: ReadonlyArray<{ id: string; name: string }>;
  /**
   * The League history row's jersey (`HistoricalLeaguePlayer.jerseyNumber`),
   * which falls back to the latest imported jersey when the record has none,
   * as Add Player → From league history prefills it.
   */
  defaultJersey: number | null;
};

/** Registers the history player in the league, as Add Player → From league history does. */
export function ActivateTab({ leagueId, details, teams, defaultJersey, onDone }: Props): JSX.Element {
  const [dob, setDob] = useState(details.dateOfBirth ?? '');
  const [jersey, setJersey] = useState(defaultJersey == null ? '' : String(defaultJersey));
  const [position, setPosition] = useState<Position | ''>((details.primaryPosition ?? '') as Position | '');
  const [teamId, setTeamId] = useState('');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setErr(null);
    try {
      const res = await registerHistoricalLeaguePlayer({
        leagueId,
        playerId: details.playerId,
        dateOfBirth: dob || undefined,
        jerseyNumber: jersey ? Number(jersey) : undefined,
        primaryPosition: (position || undefined) as Position | undefined,
        teamId: teamId || undefined,
      });
      if (!res.ok) {
        setErr(res.message);
        return;
      }
      onDone(null);
    } catch (error) {
      console.error('ActivateTab submit failed', { leagueId, playerId: details.playerId, error });
      setErr('Unable to activate right now. Please try again.');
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
        <Field label="Date of birth">
          <input type="date" value={dob} onChange={(e) => setDob(e.target.value)} className={INPUT} />
        </Field>
        <Field label="Jersey #">
          <input type="number" min={0} max={99} value={jersey} onChange={(e) => setJersey(e.target.value)} className={INPUT} />
        </Field>
        <Field label="Primary position">
          <select value={position} onChange={(e) => setPosition(e.target.value as Position | '')} className={INPUT}>
            <option value="">—</option>
            {POSITIONS.map((p) => <option key={p} value={p}>{p.replace(/_/g, ' ')}</option>)}
          </select>
        </Field>
        <Field label="Assign to team">
          <select value={teamId} onChange={(e) => setTeamId(e.target.value)} className={INPUT}>
            <option value="">— Free agent —</option>
            {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </Field>
      </div>
      <div className="flex justify-end pt-2">
        <button
          type="submit"
          disabled={saving}
          className="text-sm font-medium bg-brand-700 text-white px-4 py-2 rounded-lg hover:bg-brand-800 disabled:opacity-50"
        >
          {saving ? 'Activating…' : 'Activate'}
        </button>
      </div>
    </form>
  );
}
