import type { JSX } from 'react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getOrganizationBySlug } from '@baseball/database';
import { BillingPage } from '@/components/billing/BillingPage';
import { billingPageData, requireBillingViewer } from '@/lib/billing/billing-pages';

export const metadata: Metadata = { title: 'Billing' };

export default async function OrganizationBillingPage({
  params,
}: {
  params: { orgSlug: string };
}): Promise<JSX.Element> {
  const viewer = await requireBillingViewer();
  const organization = await getOrganizationBySlug(viewer.db, params.orgSlug);
  if (!organization) notFound();

  const data = await billingPageData(viewer, { type: 'organization', id: organization.id });
  const overviewHref = `/organization/${encodeURIComponent(params.orgSlug)}`;
  return (
    <BillingPage
      data={data}
      basePath={`${overviewHref}/billing`}
      // The overview is a 404 for a platform admin, who holds no seat here.
      backHref={data.readOnly ? `/admin/organizations/${organization.id}` : overviewHref}
      backLabel={organization.name}
    />
  );
}
