'use client';

import type { JSX } from 'react';
import { useMemo, useState } from 'react';
import type { HistoricalLeaguePlayer } from '@baseball/shared';
import { createLeaguePlayer, registerHistoricalLeaguePlayer } from './actions';
import { filterHistoryPlayers, historyPlayerLabel } from './history-player-search';

type Team = { id: string; name: string };

type Props = {
  leagueId: string;
  teams: Team[];
  /** Imported players not in the league now, offered under From league history. */
  historyPlayers: HistoricalLeaguePlayer[];
  /** Opens on From league history with this player picked (the League history tab's Add). */
  initialHistoryPlayerId?: string;
  onClose: () => void;
  onSuccess: () => void;
};

type Mode = 'new' | 'history';

/** The most matches the history picker lists at once; searching narrows the rest. */
const MAX_HISTORY_MATCHES = 50;

const POSITIONS = [
  'pitcher','catcher','first_base','second_base','third_base','shortstop',
  'left_field','center_field','right_field','designated_hitter','utility',
] as const;

type Position = typeof POSITIONS[number];

export function AddLeaguePlayerDialog({
  leagueId, teams, historyPlayers, initialHistoryPlayerId, onClose, onSuccess,
}: Props): JSX.Element {
  const initialPick = historyPlayers.find((p) => p.playerId === initialHistoryPlayerId) ?? null;
  const [mode, setMode] = useState<Mode>(initialPick ? 'history' : 'new');
  const [picked, setPicked] = useState<HistoricalLeaguePlayer | null>(initialPick);
  const [historySearch, setHistorySearch] = useState('');
  const [first, setFirst] = useState('');
  const [last, setLast] = useState('');
  const [dob, setDob] = useState('');
  const [jersey, setJersey] = useState(initialPick?.jerseyNumber != null ? String(initialPick.jerseyNumber) : '');
  const [position, setPosition] = useState<Position | ''>('');
  const [teamId, setTeamId] = useState('');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const historyMatches = useMemo(
    () => filterHistoryPlayers(historyPlayers, historySearch).slice(0, MAX_HISTORY_MATCHES),
    [historyPlayers, historySearch],
  );

  // The player-specific fields start over with each pick, so one record's
  // date of birth or position is never sent for another.
  function pick(player: HistoricalLeaguePlayer | null) {
    setPicked(player);
    setJersey(player?.jerseyNumber != null ? String(player.jerseyNumber) : '');
    setDob('');
    setPosition('');
    setErr(null);
  }

  function switchMode(next: Mode) {
    setMode(next);
    setErr(null);
    if (next === 'new') pick(null);
  }

  const details = {
    dateOfBirth: dob || undefined,
    jerseyNumber: jersey ? Number(jersey) : undefined,
    primaryPosition: (position || undefined) as Position | undefined,
    teamId: teamId || undefined,
  };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (mode === 'history' && !picked) return;
    setSaving(true);
    setErr(null);
    try {
      const res = mode === 'history' && picked
        ? await registerHistoricalLeaguePlayer({ leagueId, playerId: picked.playerId, ...details })
        : await createLeaguePlayer({ leagueId, firstName: first, lastName: last, ...details });
      if (!res.ok) {
        setErr(res.message);
        return;
      }
      onSuccess();
    } catch (error) {
      console.error('AddLeaguePlayerDialog submit failed', { leagueId, error });
      setErr('Unable to add player right now. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
      <form onSubmit={submit} className="bg-white rounded-xl shadow-xl w-full max-w-md p-6 space-y-4">
        <h2 className="text-lg font-semibold">Add Player to League</h2>
        <div className="flex rounded-lg border border-gray-300 p-0.5 text-sm" role="group" aria-label="Who to add">
          <ModeButton selected={mode === 'new'} onClick={() => switchMode('new')}>
            New player
          </ModeButton>
          <ModeButton
            selected={mode === 'history'}
            onClick={() => switchMode('history')}
            disabled={historyPlayers.length === 0}
            title={historyPlayers.length === 0 ? 'No imported players' : undefined}
          >
            From league history
          </ModeButton>
        </div>
        {err && (
          <div className="bg-red-50 border border-red-200 text-red-700 text-sm rounded px-3 py-2">
            {err}
          </div>
        )}
        {mode === 'history' && (
          picked ? (
            <div className="flex items-center justify-between gap-3 border border-gray-200 rounded-lg px-3 py-2">
              <div className="text-sm">
                <div className="font-medium text-gray-900">{picked.firstName} {picked.lastName}</div>
                <div className="text-xs text-gray-500">{historyPlayerLabel(picked)}</div>
              </div>
              <button
                type="button"
                onClick={() => pick(null)}
                className="text-xs font-medium text-gray-700 border border-gray-300 rounded-md px-2 py-1 hover:bg-gray-50"
              >
                Change
              </button>
            </div>
          ) : (
            <div className="space-y-2">
              <input
                type="text"
                value={historySearch}
                onChange={(e) => setHistorySearch(e.target.value)}
                placeholder="Search imported players…"
                aria-label="Search imported players"
                autoFocus
                className="w-full text-sm border border-gray-300 rounded-lg px-3 py-2"
              />
              <ul className="max-h-60 overflow-y-auto border border-gray-200 rounded-lg divide-y divide-gray-100">
                {historyMatches.length === 0 ? (
                  <li className="px-3 py-3 text-sm text-gray-400">No imported players match this search.</li>
                ) : (
                  historyMatches.map((player) => (
                    <li key={player.playerId}>
                      <button
                        type="button"
                        onClick={() => pick(player)}
                        className="w-full text-left text-sm px-3 py-2 hover:bg-gray-50"
                      >
                        {historyPlayerLabel(player)}
                      </button>
                    </li>
                  ))
                )}
              </ul>
            </div>
          )
        )}
        {(mode === 'new' || picked) && (
          <div className="grid grid-cols-2 gap-3">
            {mode === 'new' && (
              <>
                <Field label="First name *">
                  <input
                    required
                    value={first}
                    onChange={(e) => setFirst(e.target.value)}
                    className="w-full text-sm border border-gray-300 rounded-lg px-3 py-2"
                  />
                </Field>
                <Field label="Last name *">
                  <input
                    required
                    value={last}
                    onChange={(e) => setLast(e.target.value)}
                    className="w-full text-sm border border-gray-300 rounded-lg px-3 py-2"
                  />
                </Field>
              </>
            )}
            <Field label="Date of birth">
              <input
                type="date"
                value={dob}
                onChange={(e) => setDob(e.target.value)}
                className="w-full text-sm border border-gray-300 rounded-lg px-3 py-2"
              />
            </Field>
            <Field label="Jersey #">
              <input
                type="number"
                min={0}
                max={99}
                value={jersey}
                onChange={(e) => setJersey(e.target.value)}
                className="w-full text-sm border border-gray-300 rounded-lg px-3 py-2"
              />
            </Field>
            <Field label="Primary position">
              <select
                value={position}
                onChange={(e) => setPosition(e.target.value as Position | '')}
                className="w-full text-sm border border-gray-300 rounded-lg px-3 py-2"
              >
                <option value="">—</option>
                {POSITIONS.map((p) => (
                  <option key={p} value={p}>{p.replace(/_/g, ' ')}</option>
                ))}
              </select>
            </Field>
            <Field label="Assign to team">
              <select
                value={teamId}
                onChange={(e) => setTeamId(e.target.value)}
                className="w-full text-sm border border-gray-300 rounded-lg px-3 py-2"
              >
                <option value="">— Free agent —</option>
                {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </Field>
          </div>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="text-sm px-3 py-2 rounded-lg hover:bg-gray-100"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving || (mode === 'history' ? !picked : !first.trim() || !last.trim())}
            className="text-sm font-medium bg-brand-700 text-white px-4 py-2 rounded-lg hover:bg-brand-800 disabled:opacity-50"
          >
            {saving ? 'Saving…' : 'Add Player'}
          </button>
        </div>
      </form>
    </div>
  );
}

function ModeButton({
  selected, onClick, disabled, title, children,
}: {
  selected: boolean;
  onClick: () => void;
  disabled?: boolean;
  title?: string;
  children: React.ReactNode;
}): JSX.Element {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      disabled={disabled}
      title={title}
      className={`flex-1 rounded-md px-3 py-1.5 font-medium disabled:opacity-50 ${
        selected ? 'bg-brand-700 text-white' : 'text-gray-700 hover:bg-gray-50'
      }`}
    >
      {children}
    </button>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }): JSX.Element {
  return (
    <label className="text-xs font-medium text-gray-600 flex flex-col gap-1">
      {label}
      {children}
    </label>
  );
}
