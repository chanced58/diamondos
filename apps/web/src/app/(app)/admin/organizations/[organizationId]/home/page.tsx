import type { JSX } from 'react';
import { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { AdminBreadcrumbs } from '@/components/admin/AdminBreadcrumbs';
import { loadOrganizationDetail } from '@/lib/services/platform-admin/platform-admin-tree';
import { listOrganizationPromotions } from '@/lib/services/organizations/organization-promotions';
import { listOrganizationHomeLeagues } from '@/lib/services/organizations/organization-home';
import { organizationHref, pageData, platformAdminSession } from '@/app/(app)/admin/platform-admin-page';
import { OrganizationHomeAdmin } from '@/app/(app)/organization/[orgSlug]/home/OrganizationHomeAdmin';
import { OrganizationTabs } from '../organization-tabs';

export const metadata: Metadata = { title: 'Organization Home Page — Platform Admin' };

/** Platform admin: an organization's public home page settings. */
export default async function PlatformAdminOrganizationHomePage({
  params,
}: {
  params: { organizationId: string };
}): Promise<JSX.Element> {
  const { db, userId } = await platformAdminSession();
  const { organization } = pageData(await loadOrganizationDetail(db, userId, params.organizationId), 'the organization');
  // An automatic (one-league) organization has no home page.
  if (organization.autoCreated) redirect(organizationHref(organization.id));

  const [promotions, leagues, slugRead] = await Promise.all([
    listOrganizationPromotions(db, userId, { organizationId: organization.id }),
    listOrganizationHomeLeagues(db, userId, { organizationId: organization.id }),
    db.from('organizations').select('slug').eq('id', organization.id).maybeSingle(),
  ]);
  const promotionsView = pageData(promotions, 'the organization announcements');
  const homeLeagues = pageData(leagues, 'the organization leagues');
  if (slugRead.error || !slugRead.data) throw new Error('Could not load the organization.');

  return (
    <div className="p-8 max-w-5xl">
      <AdminBreadcrumbs
        items={[
          { label: 'Organizations', href: '/admin/organizations' },
          { label: organization.name, href: organizationHref(organization.id) },
          { label: 'Home page' },
        ]}
      />
      <h1 className="text-2xl font-bold text-gray-900 mb-6">{organization.name}</h1>
      <OrganizationTabs organizationId={organization.id} active="home" autoCreated={organization.autoCreated} />
      <OrganizationHomeAdmin
        organizationId={organization.id}
        slug={(slugRead.data as { slug: string }).slug}
        promotions={promotionsView}
        leagues={homeLeagues.leagues}
      />
    </div>
  );
}
