'use client';

import type { JSX } from 'react';
import { useState } from 'react';
import { DEFAULT_PLAYER_PRO_GRACE_DAYS, MAX_PLAYER_PRO_GRACE_DAYS } from '@baseball/shared';

/** Billing form fields for the roster Player Pro add-on (team, league and organization plans). */
export function PlayerProFields({
  initialIncludes,
  initialGraceDays,
}: {
  initialIncludes: boolean;
  initialGraceDays?: number;
}): JSX.Element {
  const [includes, setIncludes] = useState(initialIncludes);

  return (
    <div className="space-y-2">
      <label className="flex items-center gap-2 text-sm text-gray-700">
        <input
          type="checkbox"
          name="includesPlayerPro"
          checked={includes}
          onChange={(event) => setIncludes(event.target.checked)}
        />
        Includes Player Pro for every rostered player
      </label>
      {/* Hidden and disabled while unchecked: not validated or sent, so the stored grace days stay. */}
      <div className={includes ? '' : 'hidden'}>
        <label htmlFor="sub-player-pro-grace" className="block text-xs font-medium text-gray-500 mb-1">
          Grace days
        </label>
        <input
          id="sub-player-pro-grace"
          type="number"
          name="playerProGraceDays"
          min={0}
          max={MAX_PLAYER_PRO_GRACE_DAYS}
          step={1}
          disabled={!includes}
          defaultValue={initialGraceDays ?? DEFAULT_PLAYER_PRO_GRACE_DAYS}
          className="w-32 text-sm border border-gray-300 rounded-lg px-3 py-2"
        />
        <p className="text-xs text-gray-500 mt-1">How long a player keeps Player Pro after leaving a covered roster.</p>
      </div>
    </div>
  );
}
