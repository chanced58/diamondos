import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { SubscriptionTier } from '@baseball/shared';
import { invalidInput, serviceError, serviceOk, type ServiceResult } from '../result';
import { concurrentWriteRefusal } from '../write-conflict';
import { COUNTING_STATUSES, loadBilling } from './load-billing';

const inputSchema = z.object({ teamId: z.string().uuid() });

const NOT_HELD_BACK = "There's no Free plan of your own holding your team back. Reload the page to see your plan.";

function failed(teamId: string, actorUserId: string, error: unknown): ServiceResult<never> {
  console.error(`[billing] applyLeaguePlan failed team=${teamId} actor=${actorUserId}:`, error);
  return serviceError('failed', 'Something went wrong. Please try again.');
}

/**
 * Lets a team use its league's plan: a hand-set Free record of its own replaces
 * the better plan its league gives, so that record is closed. Only a Free record
 * is ever closed here; a paid one is changed by DiamondOS.
 */
export async function applyLeaguePlan(
  db: SupabaseClient,
  actorUserId: string,
  input: unknown,
): Promise<ServiceResult<null>> {
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  const { teamId } = parsed.data;

  const billing = await loadBilling(db, actorUserId, { type: 'team', id: teamId });
  if (!billing.ok) return billing;
  if (billing.data.readOnly) return serviceError('forbidden', "Only the team's head coach or athletic director can do this.");
  const { state } = billing.data;
  if (state.kind !== 'held_back' || !state.canUseLeaguePlan) return serviceError('conflict', NOT_HELD_BACK);

  // Read again right before the write, so a plan set in the meantime isn't cancelled.
  const { data, error: readError } = await db
    .from('subscriptions')
    .select('id, tier')
    .eq('entity_type', 'team')
    .eq('team_id', teamId)
    .in('status', COUNTING_STATUSES)
    .maybeSingle();
  if (readError) return failed(teamId, actorUserId, readError);
  const record = data as { id: string; tier: string } | null;
  if (record?.tier !== SubscriptionTier.FREE) return serviceError('conflict', NOT_HELD_BACK);

  const { error } = await db.rpc('set_subscription_plan', {
    p_entity_type: 'team',
    p_entity_id: teamId,
    p_tier: SubscriptionTier.FREE,
    p_status: 'cancelled',
    p_subscription_id: record.id,
  });
  if (error) return concurrentWriteRefusal<null>(error) ?? failed(teamId, actorUserId, error);
  return serviceOk(null);
}
