'use client';

import { useState, type JSX } from 'react';
import { addAwardSeasonAction } from './actions';
import { secondaryButton, textInput, type PerformAction } from './award-ui';

/** Add an earlier season InningLink has no data for, e.g. "2015 Summer". */
export function AddSeasonForm({
  leagueId,
  readOnly,
  perform,
  onAdded,
}: {
  leagueId: string;
  readOnly: boolean;
  perform: PerformAction;
  onAdded: (season: string) => void;
}): JSX.Element {
  const [season, setSeason] = useState('');
  const [busy, setBusy] = useState(false);
  const trimmed = season.trim();

  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!trimmed) return;
        setBusy(true);
        const ok = await perform(() => addAwardSeasonAction(leagueId, trimmed));
        setBusy(false);
        if (ok) {
          setSeason('');
          onAdded(trimmed);
        }
      }}
    >
      <label className="block text-sm font-medium text-gray-700">
        Add earlier season
        <input
          value={season}
          onChange={(e) => setSeason(e.target.value)}
          maxLength={60}
          disabled={readOnly}
          placeholder="e.g. 2015 Summer"
          className={`mt-1 ${textInput}`}
        />
      </label>
      <button type="submit" className={secondaryButton} disabled={readOnly || busy || !trimmed}>
        Add season
      </button>
    </form>
  );
}
