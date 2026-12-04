'use client';

import type { JSX } from 'react';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { setLeagueSchedulesGamesAction } from '@/app/(app)/league/admin/actions';
import { SCHEDULES_GAMES_TRADE_OFF, confirmSchedulesGamesChange } from '@/lib/league-admin/schedules-games-copy';

/** A league's "League schedules games" switch, on the platform admin organization page. */
export function SchedulingSwitch({
  leagueId,
  leagueName,
  schedulesGames,
}: {
  leagueId: string;
  leagueName: string;
  schedulesGames: boolean;
}): JSX.Element {
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function toggle(next: boolean): Promise<void> {
    if (!confirmSchedulesGamesChange(next, leagueName)) return;
    setSaving(true);
    setError(null);
    try {
      const message = await setLeagueSchedulesGamesAction(leagueId, next);
      if (message) {
        setError(message);
        return;
      }
      router.refresh();
    } catch (thrown) {
      console.error(`[admin-organizations] set schedules games failed league=${leagueId}:`, thrown);
      setError('Something went wrong. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <label className="flex items-center gap-2 text-xs text-gray-600">
        <input
          type="checkbox"
          role="switch"
          aria-label={`${leagueName} schedules games`}
          checked={schedulesGames}
          disabled={saving}
          onChange={(event) => void toggle(event.target.checked)}
          className="h-4 w-4 rounded border-gray-300 text-brand-700 focus:ring-brand-500 disabled:opacity-50"
        />
        League schedules games
      </label>
      <p className="mt-1 text-xs text-gray-500">{SCHEDULES_GAMES_TRADE_OFF}</p>
      {error && <p className="mt-1 text-xs text-red-600">{error}</p>}
    </div>
  );
}
