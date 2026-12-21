import type { JSX } from 'react';
import { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { AdminBreadcrumbs } from '@/components/admin/AdminBreadcrumbs';
import { loadOrganizationDetail } from '@/lib/services/platform-admin/platform-admin-tree';
import { listOrganizationPromotions } from '@/lib/services/organizations/organization-promotions';
import { organizationHref, pageData, platformAdminSession } from '@/app/(app)/admin/platform-admin-page';
import { OrganizationPromotionsManager } from '@/app/(app)/organization/[orgSlug]/home/OrganizationPromotionsManager';
import { OrganizationTabs } from '../../organization-tabs';

export const metadata: Metadata = { title: 'Announcements & Sponsors — Platform Admin' };

/** Platform admin: the announcements and sponsor ads on an organization's public home page. */
export default async function PlatformAdminOrganizationAnnouncementsPage({
  params,
}: {
  params: { organizationId: string };
}): Promise<JSX.Element> {
  const { db, userId } = await platformAdminSession();
  const { organization } = pageData(await loadOrganizationDetail(db, userId, params.organizationId), 'the organization');
  // An automatic (one-league) organization has no home page.
  if (organization.autoCreated) redirect(organizationHref(organization.id));

  const promotions = pageData(
    await listOrganizationPromotions(db, userId, { organizationId: organization.id }),
    'the organization announcements',
  );
  const homeHref = `${organizationHref(organization.id)}/home`;

  return (
    <div className="p-8 max-w-5xl">
      <AdminBreadcrumbs
        items={[
          { label: 'Organizations', href: '/admin/organizations' },
          { label: organization.name, href: organizationHref(organization.id) },
          { label: 'Home page', href: homeHref },
          { label: 'Announcements & sponsors' },
        ]}
      />
      <h1 className="text-2xl font-bold text-gray-900 mb-6">{organization.name}</h1>
      <OrganizationTabs organizationId={organization.id} active="home" autoCreated={organization.autoCreated} />
      <OrganizationPromotionsManager organizationId={organization.id} initial={promotions} />
    </div>
  );
}
