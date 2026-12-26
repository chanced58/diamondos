import type { JSX } from 'react';
import type { Metadata } from 'next';
import { PlanChangeReview } from '@/components/billing/PlanChangeReview';
import { requireBillingViewer, reviewPageData } from '@/lib/billing/billing-pages';
import type { SearchParams } from '@/lib/billing/review-link';

export const metadata: Metadata = { title: 'Review plan change' };

export default async function TeamPlanChangePage({
  params,
  searchParams,
}: {
  params: { teamId: string };
  searchParams: SearchParams;
}): Promise<JSX.Element> {
  const viewer = await requireBillingViewer();
  const billingHref = `/teams/${params.teamId}/admin/billing`;
  const review = await reviewPageData(viewer, { type: 'team', id: params.teamId }, searchParams, billingHref);
  return <PlanChangeReview review={review} billingHref={billingHref} />;
}
