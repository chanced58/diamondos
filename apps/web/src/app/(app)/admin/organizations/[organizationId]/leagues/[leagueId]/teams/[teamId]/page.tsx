import type { JSX } from 'react';
import { Metadata } from 'next';
import Link from 'next/link';
import { AdminBreadcrumbs } from '@/components/admin/AdminBreadcrumbs';
import { TeamSponsorsCard } from '@/components/promotions/TeamSponsorsCard';
import { TeamRosterPanel } from '@/components/admin/TeamRosterPanel';
import { loadTeamDetail } from '@/lib/services/platform-admin/platform-admin-tree';
import { RemoveTeamButton } from '@/app/(app)/admin/teams/RemoveTeamButton';
import {
  leagueHref,
  organizationHref,
  pageData,
  platformAdminSession,
  readCrumbNames,
} from '@/app/(app)/admin/platform-admin-page';

export const metadata: Metadata = { title: 'Team — Platform Admin' };

export default async function PlatformAdminLeagueTeamPage({
  params,
}: {
  params: { organizationId: string; leagueId: string; teamId: string };
}): Promise<JSX.Element> {
  const { organizationId, leagueId, teamId } = params;
  const { db, userId } = await platformAdminSession();
  const detail = pageData(await loadTeamDetail(db, userId, teamId, { organizationId, leagueId }), 'the team');
  const { organizationName, leagueName } = await readCrumbNames(db, organizationId, leagueId);

  return (
    <div className="p-8 max-w-4xl">
      <AdminBreadcrumbs
        items={[
          { label: 'Organizations', href: '/admin/organizations' },
          { label: organizationName, href: organizationHref(organizationId) },
          { label: leagueName, href: leagueHref(organizationId, leagueId) },
          { label: detail.team.name },
        ]}
      />
      <div className="flex items-center justify-between gap-4 mb-6">
        <h1 className="text-2xl font-bold text-gray-900">{detail.team.name}</h1>
        <RemoveTeamButton teamId={detail.team.id} teamName={detail.team.name} returnTo={leagueHref(organizationId, leagueId)} />
      </div>
      <Link href={`/admin/features/team/${detail.team.id}`} className="inline-block text-sm text-brand-700 hover:underline mb-6">
        Features
      </Link>
      <TeamRosterPanel team={detail.team} roster={detail.roster} staff={detail.staff} />
      <TeamSponsorsCard db={db} userId={userId} owner={{ kind: 'team', id: detail.team.id }} />
    </div>
  );
}
