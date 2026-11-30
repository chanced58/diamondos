'use client';

import { useEffect, useId, useRef, useState, type FormEvent, type JSX } from 'react';
import type { ScheduleTeamRow } from '@/lib/services/league-schedule/schedule-data';
import type { PlayingField } from '@/lib/services/playing-fields/playing-fields';
import { saveDraftGameAction } from './actions';
import { BUTTON, ERROR_TEXT, INPUT, LABEL, PRIMARY } from './schedule-styles';
import { useModalFocus } from './use-modal-focus';

/** The dialog's starting values; date and time are local to the field's zone. */
export interface DraftGameDraft {
  draftGameId?: string;
  homeTeamId: string;
  awayTeamId: string;
  fieldId: string;
  date: string;
  time: string;
  durationMinutes: number;
}

interface DraftGameDialogProps {
  leagueId: string;
  /** The draft on screen, so a save into a draft opened since is refused. */
  draftId: string;
  title: string;
  initial: DraftGameDraft;
  teams: ScheduleTeamRow[];
  /** Fields to choose from: active ones, plus the game's own field if it is inactive. */
  fields: PlayingField[];
  onClose: () => void;
  onSaved: () => void;
  /** Told when a save starts and ends, so the builder holds its other actions meanwhile. */
  onPendingChange?: (pending: boolean) => void;
}

export function DraftGameDialog({
  leagueId,
  draftId,
  title,
  initial,
  teams,
  fields,
  onClose,
  onSaved,
  onPendingChange,
}: DraftGameDialogProps): JSX.Element {
  const headingId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  useModalFocus(dialogRef);
  const [homeTeamId, setHomeTeamId] = useState(initial.homeTeamId);
  const [awayTeamId, setAwayTeamId] = useState(initial.awayTeamId);
  const [fieldId, setFieldId] = useState(initial.fieldId);
  const [date, setDate] = useState(initial.date);
  const [time, setTime] = useState(initial.time);
  const [duration, setDuration] = useState(String(initial.durationMinutes));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape' && !pending) onClose();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, pending]);

  const sortedTeams = [...teams].sort((a, b) => a.name.localeCompare(b.name));
  const field = fields.find((option) => option.id === fieldId) ?? null;

  function swap(): void {
    setHomeTeamId(awayTeamId);
    setAwayTeamId(homeTeamId);
  }

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (homeTeamId === awayTeamId) {
      setError('A team cannot play itself.');
      return;
    }
    setPending(true);
    onPendingChange?.(true);
    setError(null);
    try {
      const result = await saveDraftGameAction({
        leagueId,
        draftId,
        ...(initial.draftGameId ? { draftGameId: initial.draftGameId } : {}),
        homeTeamId,
        awayTeamId,
        fieldId,
        date,
        time,
        durationMinutes: Number(duration),
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      onSaved();
    } catch (thrown) {
      console.error(`[league-schedule] save game failed league=${leagueId}`, thrown);
      setError('Something went wrong. Please try again.');
    } finally {
      setPending(false);
      onPendingChange?.(false);
    }
  }

  const teamSelect = (label: string, value: string, onChange: (id: string) => void) => (
    <label className={LABEL}>
      {label}
      <select
        required
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={`${INPUT} w-full`}
      >
        <option value="">Choose a team</option>
        {sortedTeams.map((team) => (
          <option key={team.id} value={team.id}>
            {team.name}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <div
      className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !pending) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        aria-busy={pending}
        tabIndex={-1}
        className="max-h-full w-full max-w-lg overflow-y-auto rounded-xl bg-white shadow-2xl"
      >
        <form onSubmit={submit} className="p-4">
          {/* Disabled while saving, so nothing typed meanwhile is dropped when the save closes it. */}
          <fieldset disabled={pending} className="m-0 min-w-0 space-y-3 border-0 p-0">
            <h2 id={headingId} className="text-base font-semibold text-gray-900">
              {title}
            </h2>
            <div className="grid gap-3 sm:grid-cols-2">
              {teamSelect('Home team', homeTeamId, setHomeTeamId)}
              {teamSelect('Away team', awayTeamId, setAwayTeamId)}
            </div>
            <button type="button" onClick={swap} className={BUTTON}>
              Swap home and away
            </button>
            <label className={LABEL}>
              Field
              <select
                required
                value={fieldId}
                onChange={(e) => setFieldId(e.target.value)}
                className={`${INPUT} w-full`}
              >
                <option value="">Choose a field</option>
                {fields.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.displayName}
                    {option.isActive ? '' : ' (inactive)'}
                  </option>
                ))}
              </select>
            </label>
            <div className="grid gap-3 sm:grid-cols-3">
              <label className={LABEL}>
                Date
                <input
                  required
                  type="date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  className={`${INPUT} w-full`}
                />
              </label>
              <label className={LABEL}>
                Time
                <input
                  required
                  type="time"
                  value={time}
                  onChange={(e) => setTime(e.target.value)}
                  className={`${INPUT} w-full`}
                />
              </label>
              <label className={LABEL}>
                Length (minutes)
                <input
                  required
                  type="number"
                  min={30}
                  max={480}
                  value={duration}
                  onChange={(e) => setDuration(e.target.value)}
                  className={`${INPUT} w-full`}
                />
              </label>
            </div>
            {field ? (
              <p className="text-xs text-gray-500">
                Date and time are local to {field.displayName} ({field.timeZone}).
              </p>
            ) : null}
            {error ? (
              <p role="alert" className={ERROR_TEXT}>
                {error}
              </p>
            ) : null}
            <div className="flex items-center gap-2">
              <button type="submit" disabled={pending} className={PRIMARY}>
                {pending ? 'Saving…' : 'Save game'}
              </button>
              <button type="button" onClick={onClose} disabled={pending} className={BUTTON}>
                Cancel
              </button>
            </div>
          </fieldset>
        </form>
      </div>
    </div>
  );
}
