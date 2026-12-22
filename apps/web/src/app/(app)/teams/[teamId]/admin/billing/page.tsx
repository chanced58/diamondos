import type { JSX } from 'react';
import type { Metadata } from 'next';
import { BillingPage } from '@/components/billing/BillingPage';
import { billingPageData, requireBillingViewer } from '@/lib/billing/billing-pages';

export const metadata: Metadata = { title: 'Billing' };

export default async function TeamBillingPage({ params }: { params: { teamId: string } }): Promise<JSX.Element> {
  const viewer = await requireBillingViewer();
  const data = await billingPageData(viewer, { type: 'team', id: params.teamId });
  const adminHref = `/teams/${params.teamId}/admin`;
  return <BillingPage data={data} basePath={`${adminHref}/billing`} backHref={adminHref} backLabel="Team Admin" />;
}
