import type { JSX } from 'react';
import { Metadata } from 'next';
import { TeamSponsorsCard } from '@/components/promotions/TeamSponsorsCard';
import { AdminBreadcrumbs } from '@/components/admin/AdminBreadcrumbs';
import { loadLeagueRoster } from '@/lib/services/platform-admin/platform-admin-tree';
import {
  leagueHref,
  organizationHref,
  pageData,
  platformAdminSession,
  readCrumbNames,
} from '@/app/(app)/admin/platform-admin-page';

export const metadata: Metadata = { title: 'League Roster — Platform Admin' };

const TH = 'px-4 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide';

/** A league-owned opponent team: a roster the league keeps, with no team on the app to enter. */
export default async function PlatformAdminLeagueRosterPage({
  params,
}: {
  params: { organizationId: string; leagueId: string; opponentTeamId: string };
}): Promise<JSX.Element> {
  const { organizationId, leagueId, opponentTeamId } = params;
  const { db, userId } = await platformAdminSession();
  const { team, roster } = pageData(
    await loadLeagueRoster(db, userId, organizationId, leagueId, opponentTeamId),
    'the league roster',
  );
  const { organizationName, leagueName } = await readCrumbNames(db, organizationId, leagueId);

  return (
    <div className="p-8 max-w-4xl">
      <AdminBreadcrumbs
        items={[
          { label: 'Organizations', href: '/admin/organizations' },
          { label: organizationName, href: organizationHref(organizationId) },
          { label: leagueName, href: leagueHref(organizationId, leagueId) },
          { label: team.name },
        ]}
      />
      <h1 className="text-2xl font-bold text-gray-900 mb-1">{team.name}</h1>
      <p className="text-gray-500 mb-8">League roster, not on the app.</p>

      <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-3">Roster</h2>
      {roster.length === 0 ? (
        <p className="text-gray-400 text-sm">No players on this roster.</p>
      ) : (
        <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 border-b border-gray-200">
              <tr>
                <th className={`text-left ${TH}`}>Player</th>
                <th className={`text-left ${TH}`}>#</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {roster.map((player) => (
                <tr key={player.id}>
                  <td className="px-4 py-3 text-gray-900">{player.name}</td>
                  <td className="px-4 py-3 text-gray-600">{player.jerseyNumber ?? <span className="text-gray-300">&mdash;</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <TeamSponsorsCard db={db} userId={userId} owner={{ kind: 'opponent_team', id: team.id }} />
    </div>
  );
}
