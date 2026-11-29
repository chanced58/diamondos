'use client';
import type { JSX } from 'react';
import { useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { setActiveLeagueAction } from '@/lib/league-admin/active-league-actions';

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
  const [pending, startTransition] = useTransition();
  if (options.length < 2) return null;

  const isListed = options.some((option) => option.id === currentLeagueId);

  function handleChange(leagueId: string): void {
    if (!leagueId) return;
    startTransition(() => {
      void setActiveLeagueAction(leagueId).then(() => router.refresh());
    });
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
        onChange={(event) => handleChange(event.target.value)}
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
    </div>
  );
}
