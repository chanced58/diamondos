import { scheduleSettingsSchema, type ScheduleSettings } from '@baseball/shared';

/**
 * The schedule settings form's state and its conversion to and from
 * `ScheduleSettings`. Pure: the form keeps strings while typing, and
 * `toScheduleSettings` validates with the shared schema before submitting.
 */

/** Days shown Mon–Sun; values are 0 (Sunday) … 6 (Saturday). */
export const WEEK_DAYS: { day: number; label: string }[] = [
  { day: 1, label: 'Mon' },
  { day: 2, label: 'Tue' },
  { day: 3, label: 'Wed' },
  { day: 4, label: 'Thu' },
  { day: 5, label: 'Fri' },
  { day: 6, label: 'Sat' },
  { day: 0, label: 'Sun' },
];

export const DEFAULT_GAME_LENGTH_MINUTES = 120;

export type MatchupMode = ScheduleSettings['matchups']['mode'];
export type WindowState = { opens: string; closes: string };
export type FieldState = { checked: boolean; windows: Record<number, WindowState> };

export interface ScheduleFormState {
  season: string;
  startDate: string;
  endDate: string;
  daysPlayed: number[];
  fields: Record<string, FieldState>;
  gameLengthMinutes: string;
  datesOff: string[];
  matchupMode: MatchupMode;
  gamesPerOpponent: string;
  sameDivision: string;
  otherDivision: string;
  allowDoubleheaders: boolean;
  maxGamesPerWeek: string;
}

export interface FormField {
  id: string;
  displayName: string;
}

const EMPTY_WINDOW: WindowState = { opens: '', closes: '' };

export function dayLabel(day: number): string {
  return WEEK_DAYS.find((entry) => entry.day === day)?.label ?? String(day);
}

function emptyFieldState(): FieldState {
  return { checked: false, windows: {} };
}

/** The form for these settings (or the defaults), with a row for each active field. */
export function formStateFromSettings(
  settings: ScheduleSettings | null,
  activeFields: FormField[],
  defaultSeason: string,
): ScheduleFormState {
  const fields: Record<string, FieldState> = {};
  for (const field of activeFields) fields[field.id] = emptyFieldState();
  for (const chosen of settings?.fields ?? []) {
    if (!fields[chosen.fieldId]) continue; // a field no longer active is dropped
    const windows: Record<number, WindowState> = {};
    for (const window of chosen.windows) {
      windows[window.day] = { opens: window.opens, closes: window.closes };
    }
    fields[chosen.fieldId] = { checked: true, windows };
  }

  const matchups = settings?.matchups;
  return {
    season: settings?.season ?? defaultSeason,
    startDate: settings?.startDate ?? '',
    endDate: settings?.endDate ?? '',
    daysPlayed: settings?.daysPlayed ?? [],
    fields,
    gameLengthMinutes: String(settings?.gameLengthMinutes ?? DEFAULT_GAME_LENGTH_MINUTES),
    datesOff: settings?.datesOff ?? [],
    matchupMode: matchups?.mode ?? 'balanced',
    gamesPerOpponent: String(matchups?.mode === 'balanced' ? matchups.gamesPerOpponent : 1),
    sameDivision: String(matchups?.mode === 'division_weighted' ? matchups.sameDivision : 2),
    otherDivision: String(matchups?.mode === 'division_weighted' ? matchups.otherDivision : 1),
    allowDoubleheaders: settings?.allowDoubleheaders ?? false,
    maxGamesPerWeek:
      settings?.maxGamesPerWeek === null || settings?.maxGamesPerWeek === undefined
        ? ''
        : String(settings.maxGamesPerWeek),
  };
}

export function windowFor(field: FieldState, day: number): WindowState {
  return field.windows[day] ?? EMPTY_WINDOW;
}

function toNumber(value: string): number {
  return value.trim() === '' ? Number.NaN : Number(value);
}

const FIELD_LABELS: Record<string, string> = {
  season: 'Season',
  startDate: 'First day',
  endDate: 'Last day',
  daysPlayed: 'Days played',
  fields: 'Fields',
  gameLengthMinutes: 'Game length',
  datesOff: 'Dates off',
  matchups: 'Matchups',
  maxGamesPerWeek: 'Max games per week',
};

/** Windows for one checked field, or the message saying what is wrong with them. */
function fieldWindows(
  field: FormField,
  state: FieldState,
  daysPlayed: number[],
): { windows: { day: number; opens: string; closes: string }[] } | { error: string } {
  const windows: { day: number; opens: string; closes: string }[] = [];
  for (const { day, label } of WEEK_DAYS) {
    if (!daysPlayed.includes(day)) continue;
    const { opens, closes } = windowFor(state, day);
    if (opens === '' && closes === '') continue;
    if (opens === '' || closes === '') {
      return { error: `${field.displayName}: ${label} needs both an opening and a closing time.` };
    }
    if (closes <= opens) {
      return { error: `${field.displayName}: ${label} must close after it opens.` };
    }
    windows.push({ day, opens, closes });
  }
  if (windows.length === 0) {
    return { error: `${field.displayName} needs hours on at least one day played.` };
  }
  return { windows };
}

export type SettingsResult =
  | { ok: true; settings: ScheduleSettings }
  | { ok: false; errors: string[] };

/** Validates the form with the shared schema; the settings to submit, or every message to show. */
export function toScheduleSettings(
  state: ScheduleFormState,
  activeFields: FormField[],
): SettingsResult {
  const errors: string[] = [];
  const daysPlayed = WEEK_DAYS.map(({ day }) => day).filter((day) =>
    state.daysPlayed.includes(day),
  );
  if (daysPlayed.length === 0) errors.push('Choose at least one day played.');

  const fields: ScheduleSettings['fields'] = [];
  for (const field of activeFields) {
    const fieldState = state.fields[field.id];
    if (!fieldState?.checked) continue;
    const result = fieldWindows(field, fieldState, daysPlayed);
    if ('error' in result) errors.push(result.error);
    else fields.push({ fieldId: field.id, windows: result.windows });
  }
  if (activeFields.every((field) => !state.fields[field.id]?.checked)) {
    errors.push('Choose at least one field.');
  }
  if (errors.length > 0) return { ok: false, errors };

  const candidate = {
    season: state.season,
    startDate: state.startDate,
    endDate: state.endDate,
    daysPlayed,
    fields,
    gameLengthMinutes: toNumber(state.gameLengthMinutes),
    datesOff: [...new Set(state.datesOff)].sort(),
    matchups:
      state.matchupMode === 'balanced'
        ? { mode: 'balanced' as const, gamesPerOpponent: toNumber(state.gamesPerOpponent) }
        : {
            mode: 'division_weighted' as const,
            sameDivision: toNumber(state.sameDivision),
            otherDivision: toNumber(state.otherDivision),
          },
    allowDoubleheaders: state.allowDoubleheaders,
    maxGamesPerWeek: state.maxGamesPerWeek.trim() === '' ? null : toNumber(state.maxGamesPerWeek),
  };

  const parsed = scheduleSettingsSchema.safeParse(candidate);
  if (parsed.success) return { ok: true, settings: parsed.data };
  const messages = parsed.error.issues.map((issue) => {
    const label = FIELD_LABELS[String(issue.path[0] ?? '')];
    // A blank or non-numeric box reaches the schema as NaN.
    const message = issue.code === 'invalid_type' ? 'Enter a number.' : issue.message;
    return label ? `${label}: ${message}` : message;
  });
  return { ok: false, errors: [...new Set(messages)] };
}
