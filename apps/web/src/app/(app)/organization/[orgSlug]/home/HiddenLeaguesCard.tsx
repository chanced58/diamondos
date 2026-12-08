'use client';

import { useState, type JSX } from 'react';
import { useRouter } from 'next/navigation';
import type { OrganizationHomeLeagueSetting } from '@/lib/services/organizations/organization-home';
import { setOrganizationLeagueHiddenAction } from './actions';

/** Which leagues get a button on the organization home page; each switch saves at once. */
export function HiddenLeaguesCard({
  organizationId,
  leagues,
}: {
  organizationId: string;
  leagues: OrganizationHomeLeagueSetting[];
}): JSX.Element {
  const router = useRouter();
  const [hidden, setHidden] = useState<Record<string, boolean>>(
    Object.fromEntries(leagues.map((league) => [league.id, league.hiddenOnHome])),
  );
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function toggle(leagueId: string, shown: boolean): Promise<void> {
    const previous = hidden[leagueId] ?? false;
    setHidden((current) => ({ ...current, [leagueId]: !shown }));
    setBusyId(leagueId);
    setError(null);
    try {
      const message = await setOrganizationLeagueHiddenAction(organizationId, leagueId, !shown);
      if (message) {
        setHidden((current) => ({ ...current, [leagueId]: previous }));
        setError(message);
        return;
      }
      router.refresh();
    } catch (err) {
      console.error('[organization-home] hide league request failed:', err);
      setHidden((current) => ({ ...current, [leagueId]: previous }));
      setError('Something went wrong. Please try again.');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section aria-labelledby="home-leagues-heading" className="space-y-3 rounded-lg border border-gray-200 bg-white p-4">
      <div>
        <h2 id="home-leagues-heading" className="text-lg font-bold text-gray-900">
          Leagues on the home page
        </h2>
        <p className="text-sm text-gray-600">Each league shown gets a button to its own league page.</p>
      </div>
      {error ? (
        <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </p>
      ) : null}
      {leagues.length === 0 ? (
        <p className="text-sm text-gray-500">No leagues yet.</p>
      ) : (
        <ul className="divide-y divide-gray-100">
          {leagues.map((league) => {
            const shown = !(hidden[league.id] ?? false);
            return (
              <li key={league.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div>
                  <span className="font-medium text-gray-900">{league.name}</span>
                  {!league.setupCompleted || !league.slug ? (
                    <span className="block text-xs text-gray-500">Not set up yet — no home page</span>
                  ) : null}
                </div>
                <label className="flex items-center gap-2 text-sm text-gray-700">
                  <input
                    type="checkbox"
                    role="checkbox"
                    aria-label={`Shown on home page: ${league.name}`}
                    checked={shown}
                    disabled={busyId !== null}
                    onChange={(event) => void toggle(league.id, event.target.checked)}
                  />
                  Shown on home page
                </label>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
