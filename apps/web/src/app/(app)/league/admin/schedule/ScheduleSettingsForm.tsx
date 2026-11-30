'use client';

import { useState, type FormEvent, type JSX } from 'react';
import type { ScheduleSettings } from '@baseball/shared';
import { generateScheduleDraftAction } from './actions';
import { FieldHoursSection } from './FieldHoursSection';
import {
  WEEK_DAYS,
  formStateFromSettings,
  toScheduleSettings,
  type FormField,
  type ScheduleFormState,
} from './schedule-form-model';
import { BUTTON, ERROR_TEXT, INPUT, LABEL, PRIMARY, SECTION } from './schedule-styles';

interface ScheduleSettingsFormProps {
  leagueId: string;
  initialSettings: ScheduleSettings | null;
  defaultSeason: string;
  fields: FormField[];
  teamCount: number;
  divisionCount: number;
  /** Asked before building, when building replaces an open draft. */
  confirmMessage?: string;
  /** Another builder action is running: building waits for it. */
  busy?: boolean;
  /** Told when a build starts and ends, so the builder holds its other actions meanwhile. */
  onPendingChange?: (pending: boolean) => void;
  onCancel?: () => void;
  onBuilt: () => void;
}

export function ScheduleSettingsForm({
  leagueId,
  initialSettings,
  defaultSeason,
  fields,
  teamCount,
  divisionCount,
  confirmMessage,
  busy = false,
  onPendingChange,
  onCancel,
  onBuilt,
}: ScheduleSettingsFormProps): JSX.Element {
  const [form, setForm] = useState<ScheduleFormState>(() =>
    formStateFromSettings(initialSettings, fields, defaultSeason),
  );
  const [newDateOff, setNewDateOff] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [pending, setPending] = useState(false);

  const update = (patch: Partial<ScheduleFormState>): void =>
    setForm((current) => ({ ...current, ...patch }));
  const weightedUnavailable = divisionCount < 2;
  const blockedReason =
    fields.length === 0
      ? 'Add a field before building a schedule.'
      : teamCount < 2
        ? 'The league needs at least two active teams to build a schedule.'
        : null;

  function toggleDay(day: number, checked: boolean): void {
    const days = checked ? [...form.daysPlayed, day] : form.daysPlayed.filter((d) => d !== day);
    update({ daysPlayed: days });
  }

  function addDateOff(): void {
    if (!newDateOff || form.datesOff.includes(newDateOff)) return;
    update({ datesOff: [...form.datesOff, newDateOff].sort() });
    setNewDateOff('');
  }

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    const result = toScheduleSettings(form, fields);
    if (!result.ok) {
      setErrors(result.errors);
      return;
    }
    if (result.settings.matchups.mode === 'division_weighted' && weightedUnavailable) {
      setErrors(['Division weighting needs at least two divisions.']);
      return;
    }
    if (confirmMessage && !confirm(confirmMessage)) return;
    setPending(true);
    onPendingChange?.(true);
    setErrors([]);
    try {
      const response = await generateScheduleDraftAction({ leagueId, settings: result.settings });
      if (!response.ok) {
        setErrors([response.error]);
        return;
      }
      onBuilt();
    } catch (thrown) {
      console.error(`[league-schedule] build failed league=${leagueId}`, thrown);
      setErrors(['Something went wrong. Please try again.']);
    } finally {
      setPending(false);
      onPendingChange?.(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      {/* Locked while building, so nothing changed meanwhile is dropped when the build closes it. */}
      <fieldset disabled={pending} className="m-0 min-w-0 space-y-4 border-0 p-0">
        <section className={SECTION}>
          <h2 className="text-sm font-semibold text-gray-900">Season</h2>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className={LABEL}>
              Season
              <input
                value={form.season}
                maxLength={50}
                onChange={(e) => update({ season: e.target.value })}
                className={`${INPUT} w-full`}
              />
            </label>
            <label className={LABEL}>
              First day
              <input
                type="date"
                value={form.startDate}
                onChange={(e) => update({ startDate: e.target.value })}
                className={`${INPUT} w-full`}
              />
            </label>
            <label className={LABEL}>
              Last day
              <input
                type="date"
                value={form.endDate}
                onChange={(e) => update({ endDate: e.target.value })}
                className={`${INPUT} w-full`}
              />
            </label>
          </div>
          <fieldset className="space-y-1">
            <legend className="text-xs text-gray-600">Days played</legend>
            <div className="flex flex-wrap gap-3">
              {WEEK_DAYS.map(({ day, label }) => (
                <label key={day} className="flex items-center gap-1 text-sm text-gray-700">
                  <input
                    type="checkbox"
                    checked={form.daysPlayed.includes(day)}
                    onChange={(e) => toggleDay(day, e.target.checked)}
                  />
                  {label}
                </label>
              ))}
            </div>
          </fieldset>
        </section>

        <section className={SECTION}>
          <h2 className="text-sm font-semibold text-gray-900">Fields and hours</h2>
          <FieldHoursSection
            leagueId={leagueId}
            fields={fields}
            daysPlayed={form.daysPlayed}
            state={form.fields}
            onChange={(fieldId, next) => update({ fields: { ...form.fields, [fieldId]: next } })}
          />
          <label className={`${LABEL} max-w-[12rem]`}>
            Game length (minutes)
            <input
              type="number"
              min={30}
              max={480}
              value={form.gameLengthMinutes}
              onChange={(e) => update({ gameLengthMinutes: e.target.value })}
              className={`${INPUT} w-full`}
            />
          </label>
          <div className="space-y-1">
            <p className="text-xs text-gray-600">Dates off</p>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="date"
                aria-label="Date off"
                value={newDateOff}
                onChange={(e) => setNewDateOff(e.target.value)}
                className={INPUT}
              />
              <button type="button" onClick={addDateOff} disabled={!newDateOff} className={BUTTON}>
                Add date
              </button>
            </div>
            {form.datesOff.length > 0 ? (
              <ul className="flex flex-wrap gap-2">
                {form.datesOff.map((date) => (
                  <li
                    key={date}
                    className="flex items-center gap-1 rounded-md bg-gray-100 px-2 py-0.5 text-xs text-gray-700"
                  >
                    {date}
                    <button
                      type="button"
                      aria-label={`Remove ${date}`}
                      onClick={() => update({ datesOff: form.datesOff.filter((d) => d !== date) })}
                      className="text-gray-500 hover:text-gray-800"
                    >
                      ×
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        </section>

        <section className={SECTION}>
          <h2 className="text-sm font-semibold text-gray-900">Matchups and limits</h2>
          <div className="space-y-2 text-sm text-gray-700">
            {/* One label per control: the mode's radio, then each count beside it. */}
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-2">
                <input
                  type="radio"
                  name="matchups"
                  checked={form.matchupMode === 'balanced'}
                  onChange={() => update({ matchupMode: 'balanced' })}
                />
                Balanced
              </label>
              <label className="flex items-center gap-2">
                games against each opponent
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={form.gamesPerOpponent}
                  disabled={form.matchupMode !== 'balanced'}
                  onChange={(e) => update({ gamesPerOpponent: e.target.value })}
                  className={`${INPUT} w-16`}
                />
              </label>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-2">
                <input
                  type="radio"
                  name="matchups"
                  checked={form.matchupMode === 'division_weighted'}
                  disabled={weightedUnavailable}
                  onChange={() => update({ matchupMode: 'division_weighted' })}
                />
                Division weighted
              </label>
              <label className="flex items-center gap-2">
                games against each team in the same division
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={form.sameDivision}
                  disabled={form.matchupMode !== 'division_weighted'}
                  onChange={(e) => update({ sameDivision: e.target.value })}
                  className={`${INPUT} w-16`}
                />
              </label>
              <label className="flex items-center gap-2">
                in other divisions
                <input
                  type="number"
                  min={0}
                  max={10}
                  value={form.otherDivision}
                  disabled={form.matchupMode !== 'division_weighted'}
                  onChange={(e) => update({ otherDivision: e.target.value })}
                  className={`${INPUT} w-16`}
                />
              </label>
            </div>
            {weightedUnavailable ? (
              <p className="text-xs text-gray-500">
                Division weighting needs at least two divisions in the league.
              </p>
            ) : null}
          </div>
          <label className="flex items-center gap-2 text-sm text-gray-700">
            <input
              type="checkbox"
              checked={form.allowDoubleheaders}
              onChange={(e) => update({ allowDoubleheaders: e.target.checked })}
            />
            Allow doubleheaders
          </label>
          <label className={`${LABEL} max-w-[16rem]`}>
            Max games per team per week (blank for no limit)
            <input
              type="number"
              min={1}
              max={14}
              value={form.maxGamesPerWeek}
              onChange={(e) => update({ maxGamesPerWeek: e.target.value })}
              className={`${INPUT} w-full`}
            />
          </label>
        </section>
      </fieldset>

      {errors.length > 0 ? (
        <ul role="alert" className="space-y-1">
          {errors.map((message) => (
            <li key={message} className={ERROR_TEXT}>
              {message}
            </li>
          ))}
        </ul>
      ) : null}
      {blockedReason ? <p className="text-sm text-gray-600">{blockedReason}</p> : null}
      <div className="flex items-center gap-2">
        <button
          type="submit"
          disabled={pending || busy || blockedReason !== null}
          className={PRIMARY}
        >
          {pending ? 'Building…' : 'Build draft'}
        </button>
        {onCancel ? (
          <button type="button" onClick={onCancel} disabled={pending || busy} className={BUTTON}>
            Cancel
          </button>
        ) : null}
      </div>
    </form>
  );
}
