'use server';

import { revalidatePath } from 'next/cache';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { createServerClient } from '@/lib/supabase/server';
import type { AdminDatabase } from '../database-types';
import { setPlan } from '@/lib/services/billing/plans';

async function getAdminClient() {
  const authClient = createServerClient();
  const { data: { user }, error: authError } = await authClient.auth.getUser();
  if (authError || !user) throw new Error('Not authenticated');

  const supabase = createClient<AdminDatabase>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  );

  const { data: profile } = await supabase
    .from('user_profiles')
    .select('is_platform_admin')
    .eq('id', user.id)
    .single();

  if (!profile?.is_platform_admin) throw new Error('Platform admin access required');

  return { supabase, userId: user.id };
}

const VALID_TIERS = ['free', 'starter', 'pro'] as const;
const VALID_TIERS_FOR_UPDATE = ['free', 'starter', 'pro', 'enterprise'] as const;
const VALID_STATUSES = ['active', 'trial', 'past_due', 'cancelled', 'expired'] as const;

function dollarsToCents(value: string | null): number | null {
  if (!value) return null;
  const parsed = parseFloat(value);
  return Number.isNaN(parsed) ? null : Math.round(parsed * 100);
}

/** The billing fields both forms edit; every field is sent, so a cleared one clears. */
function billingDetails(formData: FormData) {
  const text = (key: string) => ((formData.get(key) as string | null) ?? '').trim() || null;
  return {
    billingContactName: text('billingContactName'),
    billingContactEmail: text('billingContactEmail'),
    trialStartsAt: text('trialStartsAt'),
    trialEndsAt: text('trialEndsAt'),
    startsAt: text('startsAt'),
    endsAt: text('endsAt'),
    monthlyPriceCents: dollarsToCents(formData.get('monthlyPriceDollars') as string | null),
    notes: text('notes'),
  };
}

function revalidatePlans() {
  revalidatePath('/admin/billing');
  revalidatePath('/admin/players');
  revalidatePath('/admin/organizations', 'layout');
}

export async function createSubscription(formData: FormData) {
  try {
    const { supabase, userId: actorUserId } = await getAdminClient();

    const entityType = formData.get('entityType') as string;
    const teamId = (formData.get('teamId') as string | null)?.trim() || null;
    const leagueId = (formData.get('leagueId') as string | null)?.trim() || null;
    const organizationId = (formData.get('organizationId') as string | null)?.trim() || null;
    const userId = (formData.get('userId') as string | null)?.trim() || null;
    const tierInput = formData.get('tier') as string;
    const tier = VALID_TIERS.find((value) => value === tierInput);
    const statusInput = formData.get('status') as string;
    const status = VALID_STATUSES.find((value) => value === statusInput);

    if (entityType !== 'team' && entityType !== 'league' && entityType !== 'organization' && entityType !== 'player') {
      return { error: `Invalid entity type: ${entityType}` };
    }
    if (entityType === 'team' && !teamId) return { error: 'Team is required when entity type is team' };
    if (entityType === 'league' && !leagueId) return { error: 'League is required when entity type is league' };
    if (entityType === 'organization' && !organizationId) {
      return { error: 'Organization is required when entity type is organization' };
    }
    if (entityType === 'player' && !userId) return { error: 'Player is required when entity type is player' };
    if (!tier) return { error: `Invalid tier: ${tierInput}` };
    if (!status) return { error: `Invalid status: ${statusInput}` };

    const details = billingDetails(formData);

    // Team, league and organization plans go through set_subscription_plan,
    // which holds the organization plan rules.
    if (entityType !== 'player') {
      const entityId = entityType === 'team' ? teamId : entityType === 'league' ? leagueId : organizationId;
      const result = await setPlan(supabase as unknown as SupabaseClient, actorUserId, {
        entityType,
        entityId,
        tier,
        status,
        details,
        createOnly: true,
      });
      if (!result.ok) return { error: result.error };
      revalidatePlans();
      return { success: true };
    }

    const { error } = await supabase.from('subscriptions').insert({
      entity_type: entityType,
      user_id: userId,
      tier,
      status,
      billing_contact_name: details.billingContactName,
      billing_contact_email: details.billingContactEmail,
      trial_starts_at: details.trialStartsAt,
      trial_ends_at: details.trialEndsAt,
      starts_at: details.startsAt,
      ends_at: details.endsAt,
      monthly_price_cents: details.monthlyPriceCents,
      notes: details.notes,
    });

    if (error) return { error: error.message };

    revalidatePlans();
    return { success: true };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

export async function updateSubscription(formData: FormData) {
  try {
    const { supabase, userId: actorUserId } = await getAdminClient();

    const id = ((formData.get('id') as string) || '').trim();
    if (!id) return { error: 'Missing or invalid subscription id' };

    const tierInput = formData.get('tier') as string;
    const tier = VALID_TIERS_FOR_UPDATE.find((value) => value === tierInput);
    const statusInput = formData.get('status') as string;
    const status = VALID_STATUSES.find((value) => value === statusInput);

    if (!tier) return { error: `Invalid tier: ${tierInput}` };
    if (!status) return { error: `Invalid status: ${statusInput}` };

    const { data: existing, error: readError } = await supabase
      .from('subscriptions')
      .select('entity_type, team_id, league_id, organization_id')
      .eq('id', id)
      .maybeSingle();
    if (readError) return { error: readError.message };
    if (!existing) return { error: 'Subscription not found' };

    const details = billingDetails(formData);

    if (existing.entity_type !== 'player') {
      const entityId =
        existing.entity_type === 'team'
          ? existing.team_id
          : existing.entity_type === 'league'
            ? existing.league_id
            : existing.organization_id;
      const result = await setPlan(supabase as unknown as SupabaseClient, actorUserId, {
        entityType: existing.entity_type,
        entityId,
        tier,
        status,
        subscriptionId: id,
        details,
      });
      if (!result.ok) return { error: result.error };
      revalidatePlans();
      return { success: true };
    }

    const { data, error } = await supabase
      .from('subscriptions')
      .update({
        tier,
        status,
        billing_contact_name: details.billingContactName,
        billing_contact_email: details.billingContactEmail,
        trial_starts_at: details.trialStartsAt,
        trial_ends_at: details.trialEndsAt,
        starts_at: details.startsAt,
        ends_at: details.endsAt,
        monthly_price_cents: details.monthlyPriceCents,
        notes: details.notes,
      })
      .eq('id', id)
      .select();

    if (error) return { error: error.message };
    if (!data || data.length === 0) return { error: 'Subscription not found' };

    revalidatePlans();
    return { success: true };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}
