import type { JSX } from 'react';
import { Metadata } from 'next';
import Link from 'next/link';
import { AdminBreadcrumbs } from '@/components/admin/AdminBreadcrumbs';
import { listOrganizationPlayers, loadOrganizationDetail } from '@/lib/services/platform-admin/platform-admin-tree';
import { leagueHref, organizationHref, pageData, platformAdminSession } from '@/app/(app)/admin/platform-admin-page';
import { OrganizationTabs } from '../organization-tabs';
import { PlayersFilters, type PlayersFilterValues } from './PlayersFilters';

export const metadata: Metadata = { title: 'Organization Players — Platform Admin' };

const TH = 'px-4 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide';

type SearchParams = Record<string, string | string[] | undefined>;

function single(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? '';
}

function readFilters(searchParams: SearchParams): PlayersFilterValues & { page: number } {
  const status = single(searchParams.status);
  const page = Number.parseInt(single(searchParams.page), 10);
  return {
    league: single(searchParams.league),
    status: status === 'assigned' || status === 'unassigned' ? status : '',
    q: single(searchParams.q),
    page: Number.isFinite(page) && page > 0 ? page : 1,
  };
}

function pageHref(base: string, filters: PlayersFilterValues, page: number): string {
  const params = new URLSearchParams();
  if (filters.league) params.set('league', filters.league);
  if (filters.status) params.set('status', filters.status);
  if (filters.q) params.set('q', filters.q);
  params.set('page', String(page));
  return `${base}?${params.toString()}`;
}

export default async function PlatformAdminOrganizationPlayersPage({
  params,
  searchParams,
}: {
  params: { organizationId: string };
  searchParams: SearchParams;
}): Promise<JSX.Element> {
  const { db, userId } = await platformAdminSession();
  const { organization, leagues } = pageData(
    await loadOrganizationDetail(db, userId, params.organizationId),
    'the organization',
  );

  const filters = readFilters(searchParams);
  const { rows, total, page, pageSize } = pageData(
    await listOrganizationPlayers(db, userId, {
      organizationId: organization.id,
      leagueId: filters.league || undefined,
      status: filters.status || undefined,
      search: filters.q || undefined,
      page: filters.page,
    }),
    'the organization players',
  );

  const base = `${organizationHref(organization.id)}/players`;
  const first = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const last = Math.min(page * pageSize, total);

  return (
    <div className="p-8 max-w-5xl">
      <AdminBreadcrumbs
        items={[
          { label: 'Organizations', href: '/admin/organizations' },
          { label: organization.name, href: organizationHref(organization.id) },
          { label: 'Players' },
        ]}
      />
      <h1 className="text-2xl font-bold text-gray-900 mb-6">{organization.name}</h1>

      <OrganizationTabs organizationId={organization.id} active="players" autoCreated={organization.autoCreated} />

      <PlayersFilters
        key={`${filters.league}|${filters.status}|${filters.q}`}
        leagues={leagues.map((league) => ({ id: league.id, name: league.name }))}
        values={filters}
      />

      {rows.length === 0 ? (
        <p className="text-gray-400 text-sm">
          {total === 0 && !filters.league && !filters.status && !filters.q
            ? 'No players in this organization yet.'
            : 'No players match these filters.'}
        </p>
      ) : (
        <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 border-b border-gray-200">
              <tr>
                <th className={`text-left ${TH}`}>Player</th>
                <th className={`text-left ${TH}`}>Assignment</th>
                <th className={`text-left ${TH}`}>Pro</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {rows.map((row) => {
                const leagueUrl = leagueHref(organization.id, row.leagueId);
                return (
                  <tr key={`${row.playerId}-${row.leagueId}`} className="hover:bg-gray-50 transition-colors">
                    <td className="px-4 py-3 text-gray-900">
                      {row.name}
                      {row.jerseyNumber !== null && <span className="ml-1 text-gray-500">#{row.jerseyNumber}</span>}
                    </td>
                    <td className="px-4 py-3 text-gray-600">
                      <Link href={leagueUrl} className="text-brand-700 hover:underline">
                        {row.leagueName}
                      </Link>
                      <span className="mx-1 text-gray-300">&rsaquo;</span>
                      {row.teamId ? (
                        <Link href={`${leagueUrl}/teams/${row.teamId}`} className="text-brand-700 hover:underline">
                          {row.teamName}
                        </Link>
                      ) : (
                        <span className="text-gray-500">Unassigned</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      {row.isPro && (
                        <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-brand-50 text-brand-700">Pro</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {total > 0 && (
        <div className="flex items-center justify-between mt-4 text-sm text-gray-500">
          <span>
            {first}&ndash;{last} of {total}
          </span>
          <div className="flex items-center gap-4">
            {page > 1 && (
              <Link href={pageHref(base, filters, page - 1)} className="text-brand-700 hover:underline">
                &larr; Previous
              </Link>
            )}
            {last < total && (
              <Link href={pageHref(base, filters, page + 1)} className="text-brand-700 hover:underline">
                Next &rarr;
              </Link>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
