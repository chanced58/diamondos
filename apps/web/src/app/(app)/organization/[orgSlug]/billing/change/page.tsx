import type { JSX } from 'react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getOrganizationBySlug } from '@baseball/database';
import { PlanChangeReview } from '@/components/billing/PlanChangeReview';
import { requireBillingViewer, reviewPageData } from '@/lib/billing/billing-pages';
import type { SearchParams } from '@/lib/billing/review-link';

export const metadata: Metadata = { title: 'Review plan change' };

export default async function OrganizationPlanChangePage({
  params,
  searchParams,
}: {
  params: { orgSlug: string };
  searchParams: SearchParams;
}): Promise<JSX.Element> {
  const viewer = await requireBillingViewer();
  const organization = await getOrganizationBySlug(viewer.db, params.orgSlug);
  if (!organization) notFound();

  const billingHref = `/organization/${encodeURIComponent(params.orgSlug)}/billing`;
  const review = await reviewPageData(viewer, { type: 'organization', id: organization.id }, searchParams, billingHref);
  return <PlanChangeReview review={review} billingHref={billingHref} />;
}
