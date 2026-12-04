import { notFound, redirect } from 'next/navigation';
import { authorizePlatformAdmin } from '@/lib/services/organizations/authorize';
import { leagueHref, pageData, platformAdminSession } from '@/app/(app)/admin/platform-admin-page';

/** The league's page now lives under its organization. */
export default async function PlatformAdminLeagueRedirectPage({
  params,
}: {
  params: { leagueId: string };
}): Promise<never> {
  const { db, userId } = await platformAdminSession();
  pageData(await authorizePlatformAdmin(db, userId), 'the league');

  const { data: league, error } = await db
    .from('leagues')
    .select('organization_id')
    .eq('id', params.leagueId)
    .maybeSingle();
  if (error) {
    console.error(`[platform-admin] league organization read failed league=${params.leagueId}:`, error);
    throw new Error('Could not load the league.');
  }
  const organizationId = (league as { organization_id: string | null } | null)?.organization_id;
  if (!organizationId) notFound();
  redirect(leagueHref(organizationId, params.leagueId));
}
