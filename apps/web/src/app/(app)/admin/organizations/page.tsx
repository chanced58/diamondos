import type { JSX } from 'react';
import { Metadata } from 'next';
import Link from 'next/link';
import { AdminBreadcrumbs } from '@/components/admin/AdminBreadcrumbs';
import { loadOrganizationTree } from '@/lib/services/platform-admin/platform-admin-tree';
import { organizationHref, pageData, platformAdminSession } from '@/app/(app)/admin/platform-admin-page';
import { InviteLeagueAdminForm } from './invite-league-admin-form';

export const metadata: Metadata = { title: 'Organizations — Platform Admin' };

const TH = 'px-4 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide';
const PRIMARY_LINK =
  'bg-brand-700 text-white text-sm font-semibold px-4 py-2 rounded-lg hover:bg-brand-800 transition-colors';
const SECONDARY_LINK =
  'bg-white border border-gray-300 text-gray-700 text-sm font-semibold px-4 py-2 rounded-lg hover:bg-gray-50 transition-colors';

export default async function PlatformAdminOrganizationsPage(): Promise<JSX.Element> {
  const { db, userId } = await platformAdminSession();
  const organizations = pageData(await loadOrganizationTree(db, userId), 'organizations');

  return (
    <div className="p-8 max-w-5xl">
      <AdminBreadcrumbs items={[{ label: 'Organizations' }]} />
      <div className="flex items-center justify-between gap-3 mb-8">
        <h1 className="text-2xl font-bold text-gray-900">Organizations</h1>
        <div className="flex items-center gap-2">
          <Link href="/admin/leagues/create" className={SECONDARY_LINK}>
            + Create league
          </Link>
          <Link href="/admin/organizations/create" className={PRIMARY_LINK}>
            + Create organization
          </Link>
        </div>
      </div>

      <InviteLeagueAdminForm />

      {organizations.length === 0 ? (
        <p className="text-gray-400 text-sm">No organizations yet.</p>
      ) : (
        <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 border-b border-gray-200">
              <tr>
                <th className={`text-left ${TH}`}>Organization</th>
                <th className={`text-right ${TH}`}>Leagues</th>
                <th className={`text-right ${TH}`}>Teams</th>
                <th className={`text-right ${TH}`}>Players</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {organizations.map((organization) => (
                <tr key={organization.id} className="hover:bg-gray-50 transition-colors">
                  <td className="px-4 py-3">
                    <Link href={organizationHref(organization.id)} className="font-medium text-gray-900 hover:underline">
                      {organization.name}
                    </Link>
                    {organization.autoCreated && (
                      <span className="ml-2 text-xs font-medium px-2 py-0.5 rounded-full bg-gray-100 text-gray-600">
                        Single league
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right text-gray-600">{organization.leagueCount}</td>
                  <td className="px-4 py-3 text-right text-gray-600">{organization.teamCount}</td>
                  <td className="px-4 py-3 text-right text-gray-600">{organization.playerCount}</td>
                  <td className="px-4 py-3 text-right">
                    <Link href={organizationHref(organization.id)} className="text-xs text-brand-700 hover:underline">
                      Manage &rarr;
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
