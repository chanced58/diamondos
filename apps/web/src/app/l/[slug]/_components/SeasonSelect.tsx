'use client';

import type { JSX } from 'react';
import type { SeasonOption } from '@/lib/league-home/season-view';

/** A season's label in the picker: its name, marked current or imported. */
function seasonLabel(option: SeasonOption): string {
  return `${option.season}${option.current ? ' (current)' : ''}${option.imported ? ' (imported)' : ''}`;
}

const TONES = {
  hero: {
    // league-hero-soft: opaque in Dark and Dugout, where 80% white fails 4.5:1.
    label: 'league-hero-soft text-white/80',
    select: 'rounded-md bg-black/20 px-2 py-1 font-semibold text-white backdrop-blur',
  },
  surface: {
    label: 'text-app-fg-muted',
    select: 'rounded-md border border-app-border bg-app-surface-2 px-2 py-1 font-semibold text-app-fg',
  },
} as const;

/**
 * The league pages' season picker: every season, newest first, with the
 * current and imported ones marked. A GET form, so it works without
 * JavaScript (the Go button); with it, picking a season loads it at once.
 * Renders nothing for fewer than two seasons.
 */
export function SeasonSelect({
  action,
  options,
  active,
  hidden = {},
  tone,
}: {
  action: string;
  options: SeasonOption[];
  active: string;
  /** Other query values to keep, e.g. the stats page's tab. */
  hidden?: Record<string, string>;
  tone: keyof typeof TONES;
}): JSX.Element | null {
  if (options.length < 2) return null;
  const styles = TONES[tone];
  return (
    <form action={action} method="get" className="inline-flex items-center gap-2 text-sm">
      {Object.entries(hidden).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <label htmlFor="league-season-select" className={`font-semibold ${styles.label}`}>
        Season
      </label>
      <select
        id="league-season-select"
        name="season"
        defaultValue={active}
        onChange={(event) => event.currentTarget.form?.requestSubmit()}
        className={styles.select}
      >
        {options.map((option) => (
          // Chrome on Windows and Linux and Firefox draw the list with the
          // select's colors; keep the options dark on light whatever the tone.
          <option key={option.season} value={option.season} className="bg-white text-gray-900">
            {seasonLabel(option)}
          </option>
        ))}
      </select>
      <noscript>
        <button type="submit" className={styles.select}>
          Go
        </button>
      </noscript>
    </form>
  );
}
