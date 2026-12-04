'use client';

import type { JSX } from 'react';
import { useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';

export interface PlayersFilterValues {
  league: string;
  status: '' | 'assigned' | 'unassigned';
  q: string;
}

const FIELD =
  'border border-gray-300 rounded-lg px-3 py-2 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-brand-500';

/** League, assigned/unassigned and name filters; writes `?league=&status=&q=&page=` (page back to 1). */
export function PlayersFilters({
  leagues,
  values,
}: {
  leagues: Array<{ id: string; name: string }>;
  values: PlayersFilterValues;
}): JSX.Element {
  const router = useRouter();
  const pathname = usePathname();
  const [search, setSearch] = useState(values.q);

  function apply(next: PlayersFilterValues): void {
    const params = new URLSearchParams();
    if (next.league) params.set('league', next.league);
    if (next.status) params.set('status', next.status);
    if (next.q.trim()) params.set('q', next.q.trim());
    params.set('page', '1');
    router.push(`${pathname}?${params.toString()}`);
  }

  return (
    <form
      className="flex flex-wrap items-center gap-3 mb-4"
      onSubmit={(event) => {
        event.preventDefault();
        apply({ ...values, q: search });
      }}
    >
      <select
        aria-label="League"
        value={values.league}
        onChange={(event) => apply({ ...values, q: search, league: event.target.value })}
        className={FIELD}
      >
        <option value="">All leagues</option>
        {leagues.map((league) => (
          <option key={league.id} value={league.id}>
            {league.name}
          </option>
        ))}
      </select>
      <select
        aria-label="Assignment"
        value={values.status}
        onChange={(event) =>
          apply({ ...values, q: search, status: event.target.value as PlayersFilterValues['status'] })
        }
        className={FIELD}
      >
        <option value="">Assigned and unassigned</option>
        <option value="assigned">Assigned</option>
        <option value="unassigned">Unassigned</option>
      </select>
      <input
        type="search"
        aria-label="Search by name"
        placeholder="Search by name"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        className={`${FIELD} flex-1 min-w-[180px] placeholder-gray-400`}
      />
      <button
        type="submit"
        className="bg-brand-700 text-white text-sm font-semibold px-4 py-2 rounded-lg hover:bg-brand-800 transition-colors"
      >
        Search
      </button>
    </form>
  );
}
