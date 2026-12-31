import type { JSX } from 'react';
import type { Metadata } from 'next';
import { BillingPage } from '@/components/billing/BillingPage';
import { billingPageData, requireBillingViewer } from '@/lib/billing/billing-pages';
import { createStripeClient, stripeBillingConfig } from '@/lib/billing/stripe/config';
import { reconcileCheckoutReturn } from '@/lib/billing/stripe/checkout';

export const metadata: Metadata = { title: 'Billing' };

export default async function TeamBillingPage({ params, searchParams }: { params: { teamId: string }; searchParams?: { checkout?: string | string[] } }): Promise<JSX.Element> {
  const viewer = await requireBillingViewer();
  const ref = { type: 'team' as const, id: params.teamId };
  const checkoutSuccess = searchParams?.checkout === 'success';
  let data = await billingPageData(viewer, ref);
  if (checkoutSuccess && !data.readOnly && data.stripe?.pendingCheckout) {
    try {
      const config = stripeBillingConfig();
      if (config) await reconcileCheckoutReturn(viewer.db, createStripeClient(config), config, params.teamId);
      data = await billingPageData(viewer, ref);
    } catch (error) {
      console.error(`[billing.stripe] Checkout return reconciliation failed team=${params.teamId}`, error);
    }
  }
  const adminHref = `/teams/${params.teamId}/admin`;
  return <BillingPage data={data} basePath={`${adminHref}/billing`} backHref={adminHref} backLabel="Team Admin" checkoutSuccess={checkoutSuccess} />;
}
