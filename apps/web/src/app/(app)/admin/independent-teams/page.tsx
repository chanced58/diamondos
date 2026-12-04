import type { JSX } from 'react';
import { Metadata } from 'next';
import Link from 'next/link';
import { AdminBreadcrumbs } from '@/components/admin/AdminBreadcrumbs';
import { listIndependentTeams } from '@/lib/services/platform-admin/platform-admin-tree';
import { pageData, platformAdminSession } from '@/app/(app)/admin/platform-admin-page';

export const metadata: Metadata = { title: 'Independent Teams — Platform Admin' };

const TH = 'px-4 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide';

/** Teams in no active league. */
export default async function PlatformAdminIndependentTeamsPage(): Promise<JSX.Element> {
  const { db, userId } = await platformAdminSession();
  const teams = pageData(await listIndependentTeams(db, userId), 'independent teams');

  return (
    <div className="p-8 max-w-5xl">
      <AdminBreadcrumbs items={[{ label: 'Independent teams' }]} />
      <div className="flex items-center justify-between gap-3 mb-1">
        <h1 className="text-2xl font-bold text-gray-900">Independent teams</h1>
        <Link
          href="/admin/create-team"
          className="bg-brand-700 text-white text-sm font-semibold px-4 py-2 rounded-lg hover:bg-brand-800 transition-colors"
        >
          + Create team
        </Link>
      </div>
      <p className="text-gray-500 mb-8">Teams that are not in any league.</p>

      {teams.length === 0 ? (
        <p className="text-gray-400 text-sm">Every team is in a league.</p>
      ) : (
        <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 border-b border-gray-200">
              <tr>
                <th className={`text-left ${TH}`}>Team</th>
                <th className={`text-left ${TH}`}>Organization</th>
                <th className={`text-right ${TH}`}>Members</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {teams.map((team) => (
                <tr key={team.id} className="hover:bg-gray-50 transition-colors">
                  <td className="px-4 py-3">
                    <Link href={`/admin/independent-teams/${team.id}`} className="font-medium text-gray-900 hover:underline">
                      {team.name}
                    </Link>
                  </td>
                  <td className="px-4 py-3 text-gray-600">
                    {team.organization ?? <span className="text-gray-300">&mdash;</span>}
                  </td>
                  <td className="px-4 py-3 text-right text-gray-600">{team.memberCount}</td>
                  <td className="px-4 py-3 text-right">
                    <Link href={`/teams/${team.id}/admin`} className="text-xs text-brand-700 hover:underline">
                      Enter team &rarr;
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
