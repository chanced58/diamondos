import type { JSX } from 'react';
import { appliedLeagueTier, type PlanRecord } from '@baseball/shared';
import { Metadata } from 'next';
import Link from 'next/link';
import { AdminBreadcrumbs } from '@/components/admin/AdminBreadcrumbs';
import { loadOrganizationDetail } from '@/lib/services/platform-admin/platform-admin-tree';
import { leagueHref, pageData, platformAdminSession } from '@/app/(app)/admin/platform-admin-page';
import { AddExistingLeagueForm, MoveLeagueForm } from './league-controls';
import { OrganizationTabs } from './organization-tabs';
import { SchedulingSwitch } from './scheduling-switch';
import { PlanControl } from './plan-control';

export const metadata: Metadata = { title: 'Organization — Platform Admin' };

const SECTION_HEADING = 'text-sm font-semibold text-gray-500 uppercase tracking-wide mb-3';

export default async function PlatformAdminOrganizationPage({
  params,
}: {
  params: { organizationId: string };
}): Promise<JSX.Element> {
  const { db, userId } = await platformAdminSession();
  const { organization, leagues, admins, plan } = pageData(
    await loadOrganizationDetail(db, userId, params.organizationId),
    'the organization',
  );

  const [otherLeaguesRead, organizationsRead] = await Promise.all([
    db.from('leagues').select('id, name').neq('organization_id', organization.id).order('name'),
    db.from('organizations').select('id, name').neq('id', organization.id).order('name'),
  ]);
  if (otherLeaguesRead.error) {
    console.error(`[admin-organizations] other leagues read failed organization=${organization.id}:`, otherLeaguesRead.error);
  }
  if (organizationsRead.error) {
    console.error(`[admin-organizations] other organizations read failed organization=${organization.id}:`, organizationsRead.error);
  }
  const otherLeagues = (otherLeaguesRead.data ?? []) as Array<{ id: string; name: string }>;
  const otherOrganizations = (organizationsRead.data ?? []) as Array<{ id: string; name: string }>;
  const singleLeague = plan.singleLeagueId ? leagues.find((league) => league.id === plan.singleLeagueId) : undefined;

  return (
    <div className="p-8 max-w-4xl">
      <AdminBreadcrumbs items={[{ label: 'Organizations', href: '/admin/organizations' }, { label: organization.name }]} />
      <div className="mb-6">
        <div className="flex items-center gap-2">
          <h1 className="text-2xl font-bold text-gray-900">{organization.name}</h1>
          {organization.autoCreated && (
            <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-gray-100 text-gray-600">Single league</span>
          )}
        </div>
        {organization.stateCode && <p className="text-gray-500 mt-1">{organization.stateCode}</p>}
        <Link href={`/admin/features/organization/${organization.id}`} className="text-sm text-brand-700 hover:underline">
          Features
        </Link>
      </div>

      <OrganizationTabs organizationId={organization.id} active="leagues" autoCreated={organization.autoCreated} />

      <h2 className={SECTION_HEADING}>Plan</h2>
      <div className="bg-white border border-gray-200 rounded-xl p-5 mb-8">
        {singleLeague ? (
          <>
            <p className="text-xs text-gray-500 mb-2">
              This organization has one league, so its plan is the plan of {singleLeague.name}.
            </p>
            <PlanControl entityType="league" entityId={singleLeague.id} entityLabel={singleLeague.name} current={singleLeague.ownPlan} />
          </>
        ) : (
          <PlanControl entityType="organization" entityId={organization.id} entityLabel={organization.name} current={plan.organization} />
        )}
        {plan.needsOrganizationPlan && (
          <p className="mt-3 text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
            Some leagues here have their own paid plan while the organization has none. Put the organization on a paid
            plan; until then those leagues can&apos;t be raised.
          </p>
        )}
      </div>

      <div className="flex items-center justify-between mb-3">
        <h2 className={`${SECTION_HEADING} mb-0`}>Leagues</h2>
        <Link href={`/admin/leagues/create?organizationId=${organization.id}`} className="text-sm text-brand-700 hover:underline">
          + Create league
        </Link>
      </div>
      {leagues.length === 0 ? (
        <p className="text-gray-400 text-sm">No leagues in this organization yet.</p>
      ) : (
        <div className="bg-white border border-gray-200 rounded-xl divide-y divide-gray-100">
          {leagues.map((league) => (
            <div key={league.id} className="flex flex-wrap items-start justify-between gap-4 px-4 py-3">
              <div className="min-w-0">
                <Link href={leagueHref(organization.id, league.id)} className="font-medium text-gray-900 hover:underline">
                  {league.name}
                </Link>
                <p className="text-xs text-gray-500 mt-0.5">
                  {league.teamCount} team{league.teamCount === 1 ? '' : 's'}
                  {!league.setupDone && ' · Setup not finished'}
                </p>
                <p className="text-xs text-gray-500 mt-0.5">
                  Plan: <span className="capitalize">{league.appliedTier}</span>
                  {league.ownPlan && <> (own: <span className="capitalize">{league.ownPlan.tier}</span>)</>}
                  {appliedFromOrganization(league.ownPlan, plan.organization) && ' — from the organization'}
                </p>
                <div className="mt-2">
                  <SchedulingSwitch leagueId={league.id} leagueName={league.name} schedulesGames={league.schedulesGames} />
                </div>
              </div>
              <MoveLeagueForm
                leagueId={league.id}
                leagueName={league.name}
                currentOrganizationId={organization.id}
                organizations={otherOrganizations}
              />
            </div>
          ))}
        </div>
      )}

      <h2 className={`${SECTION_HEADING} mt-10`}>Add existing league</h2>
      <div className="bg-white border border-gray-200 rounded-xl p-5">
        {otherLeaguesRead.error ? (
          <p className="text-sm text-red-600">Couldn&apos;t load leagues. Refresh to try again.</p>
        ) : (
          <AddExistingLeagueForm organizationId={organization.id} leagues={otherLeagues} />
        )}
      </div>

      <h2 className={`${SECTION_HEADING} mt-10`}>Organization admins</h2>
      {admins.length === 0 ? (
        <p className="text-gray-400 text-sm">No organization admins.</p>
      ) : (
        <ul className="bg-white border border-gray-200 rounded-xl divide-y divide-gray-100">
          {admins.map((admin) => (
            <li key={admin.userId} className="px-4 py-3 text-sm text-gray-900">
              {admin.name || 'Unknown'}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** True when the organization's plan raises the league above its own. */
function appliedFromOrganization(own: PlanRecord | null, organization: PlanRecord | null): boolean {
  return appliedLeagueTier(own, null) !== appliedLeagueTier(own, organization);
}
