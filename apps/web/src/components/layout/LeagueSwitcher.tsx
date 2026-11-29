'use client';
import type { JSX } from 'react';
import { useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { setActiveLeagueAction } from '@/lib/league-admin/active-league-actions';
import { leagueSwitchDestination } from '@/lib/league-admin/league-switch-destination';

export interface LeagueOption {
  id: string;
  name: string;
  organizationName: string | null;
}

const OTHER_LEAGUES = 'Other leagues';

function groupByOrganization(options: LeagueOption[]): Array<[string, LeagueOption[]]> {
  const groups = new Map<string, LeagueOption[]>();
  for (const option of options) {
    const label = option.organizationName ?? OTHER_LEAGUES;
    groups.set(label, [...(groups.get(label) ?? []), option]);
  }
  return [...groups.entries()];
}

export function LeagueSwitcher({
  options,
  currentLeagueId,
}: {
  options: LeagueOption[];
  currentLeagueId?: string;
}): JSX.Element | null {
  const router = useRouter();
  const pathname = usePathname();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (options.length < 2) return null;

  const isListed = options.some((option) => option.id === currentLeagueId);

  async function handleChange(leagueId: string): Promise<void> {
    if (!leagueId) return;
    setPending(true);
    setError(null);
    try {
      const result = await setActiveLeagueAction(leagueId);
      if (!result.ok) {
        console.error(`[league-switcher] switch refused league=${leagueId}`);
        setError('Could not switch to that league.');
        return;
      }
      // A page that names its league in the URL would keep the old one on refresh.
      // The query is read at switch time (not useSearchParams) so the sidebar
      // never needs a Suspense boundary.
      const destination = leagueSwitchDestination(pathname, new URLSearchParams(window.location.search), leagueId);
      if (destination) router.push(destination);
      else router.refresh();
    } catch (thrown) {
      console.error(`[league-switcher] switch failed league=${leagueId}:`, thrown);
      setError('Could not switch leagues. Please try again.');
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="px-3 pb-2">
      <label htmlFor="league-switcher" className="block text-xs text-gray-500 mb-1">
        League
      </label>
      <select
        id="league-switcher"
        value={isListed ? currentLeagueId : ''}
        disabled={pending}
        onChange={(event) => void handleChange(event.target.value)}
        className="w-full rounded-md border border-gray-300 bg-white text-gray-900 text-sm px-2 py-1"
      >
        {!isListed && (
          <option value="" disabled>
            Select a league
          </option>
        )}
        {groupByOrganization(options).map(([label, group]) => (
          <optgroup key={label} label={label}>
            {group.map((option) => (
              <option key={option.id} value={option.id}>
                {option.name}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      {error && (
        <p role="alert" className="mt-1 text-xs text-red-600">
          {error}
        </p>
      )}
    </div>
  );
}
