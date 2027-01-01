import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

export interface StripeTeamBilling {
  team_id: string;
  checkout_attempt_id: string;
  checkout_price_id: string;
  checkout_started_at: string;
  checkout_session_id: string | null;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  subscription_id: string | null;
  stripe_status: string;
  past_due_since?: string | null;
  current_period_end: string | null;
  cancel_at_period_end: boolean;
  sync_version: number;
  updated_at: string;
}

export function hasOpenStripeSubscription(row: StripeTeamBilling): boolean {
  return row.stripe_subscription_id !== null && !['canceled', 'incomplete_expired'].includes(row.stripe_status);
}

export async function readStripeTeamBilling(db: SupabaseClient, teamId: string): Promise<StripeTeamBilling | null> {
  const { data, error } = await db.from('stripe_team_billing').select('*').eq('team_id', teamId).maybeSingle();
  if (error) throw error;
  return data as StripeTeamBilling | null;
}

export async function readStripeCustomerBilling(db: SupabaseClient, customerId: string): Promise<StripeTeamBilling | null> {
  const { data, error } = await db.from('stripe_team_billing').select('*').eq('stripe_customer_id', customerId).maybeSingle();
  if (error) throw error;
  return data as StripeTeamBilling | null;
}

export async function reserveStripeCheckout(db: SupabaseClient, teamId: string, actorId: string, priceId: string): Promise<StripeTeamBilling> {
  const { data, error } = await db.rpc('reserve_stripe_team_checkout', {
    p_team_id: teamId, p_actor_id: actorId, p_price_id: priceId,
  });
  if (error) throw error;
  return data as StripeTeamBilling;
}

export async function storeCheckoutSession(db: SupabaseClient, row: StripeTeamBilling, sessionId: string): Promise<void> {
  const { error } = await db.from('stripe_team_billing').update({ checkout_session_id: sessionId })
    .eq('team_id', row.team_id).eq('checkout_attempt_id', row.checkout_attempt_id);
  if (error) throw error;
}

export async function expireStripeCheckout(db: SupabaseClient, row: Pick<StripeTeamBilling, 'team_id' | 'checkout_attempt_id'>, forgetCustomer = false): Promise<void> {
  const { error } = await db.rpc('expire_stripe_team_checkout', {
    p_team_id: row.team_id, p_attempt_id: row.checkout_attempt_id,
    ...(forgetCustomer && { p_forget_customer: true }),
  });
  if (error) throw error;
}
