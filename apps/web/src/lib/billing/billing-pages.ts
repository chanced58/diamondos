import { notFound, redirect } from 'next/navigation';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/stateless-client';
import type { BillingOwnerType } from '@baseball/shared';
import { createServerClient } from '@/lib/supabase/server';
import { authorizeBilling } from '@/lib/services/billing/authorize';
import { loadBilling, type BillingPageData } from '@/lib/services/billing/load-billing';
import { loadPlanChangeReview, type PlanChangeReviewData } from '@/lib/services/billing/preview-change';
import type { ServiceResult } from '@/lib/services/result';
import { isBillingPageOpen } from './billing-gate';
import { parseReviewQuery, type SearchParams } from './review-link';

/** What the team's and the organization's Billing routes share. */

export interface BillingViewer {
  db: SupabaseClient;
  userId: string;
}

type BillingRef = { type: BillingOwnerType; id: string };

export async function requireBillingViewer(): Promise<BillingViewer> {
  const auth = createServerClient();
  const {
    data: { user },
  } = await auth.auth.getUser();
  if (!user) redirect('/login');
  return {
    db: createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!),
    userId: user.id,
  };
}

/** The data, a 404 for whoever may not see it, or the error page: a failed read is never an empty page. */
function dataOrNotFound<T>(result: ServiceResult<T>): T {
  if (result.ok) return result.data;
  if (result.code === 'failed') throw new Error(result.error);
  notFound();
}

export async function billingPageData({ db, userId }: BillingViewer, ref: BillingRef): Promise<BillingPageData> {
  return dataOrNotFound(await loadBilling(db, userId, ref));
}

/**
 * Sends a link with no such change (unknown plan, or the current one) back to
 * the Billing page, but only for a viewer who may see it: anyone else gets the
 * same 404 as for a page that doesn't exist.
 */
export async function reviewPageData(
  viewer: BillingViewer,
  ref: BillingRef,
  searchParams: SearchParams,
  billingHref: string,
): Promise<PlanChangeReviewData> {
  const query = parseReviewQuery(searchParams);
  if (!query) {
    await billingPageData(viewer, ref);
    redirect(billingHref);
  }

  const players = query.players ?? (await billingPageData(viewer, ref)).current.playerProfiles;
  const result = await loadPlanChangeReview(viewer.db, viewer.userId, { ...ref, ...query, players });
  if (!result.ok && (result.code === 'invalid' || result.code === 'conflict')) redirect(billingHref);
  return dataOrNotFound(result);
}

/** Whether Team Admin shows its Billing card. A failed check leaves the card out, never the page. */
export async function showBillingCard(db: SupabaseClient, userId: string, teamId: string): Promise<boolean> {
  if (!isBillingPageOpen()) return false;
  try {
    return (await authorizeBilling(db, userId, { type: 'team', id: teamId })).ok;
  } catch (error) {
    console.error(`[billing] billing card check failed team=${teamId} user=${userId}:`, error);
    return false;
  }
}
