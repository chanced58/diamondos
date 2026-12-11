import type { JSX } from 'react';
import { Metadata } from 'next';
import Link from 'next/link';
import { AdminBreadcrumbs } from '@/components/admin/AdminBreadcrumbs';
import { TeamRosterPanel } from '@/components/admin/TeamRosterPanel';
import { loadTeamDetail } from '@/lib/services/platform-admin/platform-admin-tree';
import { RemoveTeamButton } from '@/app/(app)/admin/teams/RemoveTeamButton';
import { pageData, platformAdminSession } from '@/app/(app)/admin/platform-admin-page';

export const metadata: Metadata = { title: 'Team — Platform Admin' };

export default async function PlatformAdminIndependentTeamPage({
  params,
}: {
  params: { teamId: string };
}): Promise<JSX.Element> {
  const { db, userId } = await platformAdminSession();
  const { team, roster, staff } = pageData(await loadTeamDetail(db, userId, params.teamId, 'independent'), 'the team');

  return (
    <div className="p-8 max-w-4xl">
      <AdminBreadcrumbs items={[{ label: 'Independent teams', href: '/admin/independent-teams' }, { label: team.name }]} />
      <div className="flex items-center justify-between gap-4 mb-6">
        <h1 className="text-2xl font-bold text-gray-900">{team.name}</h1>
        <RemoveTeamButton teamId={team.id} teamName={team.name} returnTo="/admin/independent-teams" />
      </div>
      <Link href={`/admin/features/team/${team.id}`} className="inline-block text-sm text-brand-700 hover:underline mb-6">
        Features
      </Link>
      <TeamRosterPanel team={team} roster={roster} staff={staff} />
    </div>
  );
}
