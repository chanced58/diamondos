'use client';

import type { JSX } from 'react';
import Link from 'next/link';
import {
  WEEK_DAYS,
  windowFor,
  type FieldState,
  type FormField,
  type WindowState,
} from './schedule-form-model';
import { INPUT } from './schedule-styles';

interface FieldHoursSectionProps {
  leagueId: string;
  fields: FormField[];
  daysPlayed: number[];
  state: Record<string, FieldState>;
  onChange: (fieldId: string, next: FieldState) => void;
}

/** A row per active field: a checkbox, then an opens/closes pair for each day played. */
export function FieldHoursSection({
  leagueId,
  fields,
  daysPlayed,
  state,
  onChange,
}: FieldHoursSectionProps): JSX.Element {
  if (fields.length === 0) {
    return (
      <p className="text-sm text-gray-600">
        The league has no active fields.{' '}
        <Link
          href={`/league/admin/fields?leagueId=${encodeURIComponent(leagueId)}`}
          className="text-brand-700 hover:underline"
        >
          Add a field
        </Link>{' '}
        before building a schedule.
      </p>
    );
  }

  const playedDays = WEEK_DAYS.filter(({ day }) => daysPlayed.includes(day));

  return (
    <div className="space-y-3">
      <p className="text-xs text-gray-500">
        Leave a day blank when the field is not available that day.
      </p>
      {fields.map((field) => {
        const fieldState = state[field.id] ?? { checked: false, windows: {} };
        const setWindow = (day: number, window: WindowState): void =>
          onChange(field.id, { ...fieldState, windows: { ...fieldState.windows, [day]: window } });
        return (
          <div key={field.id} className="rounded-md border border-gray-200 p-3 space-y-2">
            <label className="flex items-center gap-2 text-sm font-medium text-gray-800">
              <input
                type="checkbox"
                checked={fieldState.checked}
                onChange={(e) => onChange(field.id, { ...fieldState, checked: e.target.checked })}
              />
              {field.displayName}
            </label>
            {fieldState.checked && playedDays.length === 0 ? (
              <p className="text-xs text-gray-500">Choose the days played to set hours.</p>
            ) : null}
            {fieldState.checked ? (
              <div className="grid gap-2 sm:grid-cols-2">
                {playedDays.map(({ day, label }) => {
                  const window = windowFor(fieldState, day);
                  return (
                    <div key={day} className="flex items-center gap-2 text-xs text-gray-600">
                      <span className="w-8">{label}</span>
                      <input
                        type="time"
                        aria-label={`${field.displayName} ${label} opens`}
                        value={window.opens}
                        onChange={(e) => setWindow(day, { ...window, opens: e.target.value })}
                        className={INPUT}
                      />
                      <span>to</span>
                      <input
                        type="time"
                        aria-label={`${field.displayName} ${label} closes`}
                        value={window.closes}
                        onChange={(e) => setWindow(day, { ...window, closes: e.target.value })}
                        className={INPUT}
                      />
                    </div>
                  );
                })}
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
