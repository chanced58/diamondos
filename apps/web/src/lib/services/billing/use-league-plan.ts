import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { SubscriptionTier } from '@baseball/shared';
import { invalidInput, serviceError, serviceOk, type ServiceResult } from '../result';
import { concurrentWriteRefusal } from '../write-conflict';
import { reviewPlanChange } from './preview-change';

const inputSchema = z.object({
  teamId: z.string().uuid(),
  /** The review's `confirmation`: what the coach was shown. */
  confirmation: z.string().min(1),
});

const NOT_HELD_BACK = "There's no Free plan of your own holding your team back. Reload the page to see your plan.";
export const REVIEW_CHANGED =
  'What this change does has changed since you opened this page. Reload the page to review it again.';

function failed(teamId: string, actorUserId: string, error: unknown): ServiceResult<never> {
  console.error(`[billing] applyLeaguePlan failed team=${teamId} actor=${actorUserId}:`, error);
  return serviceError('failed', 'Something went wrong. Please try again.');
}

function hintOf(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null ? (error as { hint?: string }).hint : undefined;
}

/**
 * Lets a team use its league's plan: a hand-set Free record of its own replaces
 * the better plan its league gives, so that record is closed. Only a Free record
 * is ever closed here; a paid one is changed by InningLink.
 *
 * The review is worked out again first and must match what the coach was shown,
 * and the database closes the record only while it is still the Free record that
 * review read (`use_league_plan`, under the record's lock), so a plan set or
 * edited in the meantime is never cancelled unseen.
 */
export async function applyLeaguePlan(
  db: SupabaseClient,
  actorUserId: string,
  input: unknown,
): Promise<ServiceResult<null>> {
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  const { teamId, confirmation } = parsed.data;

  const reviewed = await reviewPlanChange(db, actorUserId, {
    type: 'team',
    id: teamId,
    plan: SubscriptionTier.FREE,
    period: 'monthly',
    players: false,
  });
  if (!reviewed.ok) {
    // Asking for Free on a team that isn't held back is asking for its current plan.
    return reviewed.code === 'conflict' ? serviceError('conflict', NOT_HELD_BACK) : reviewed;
  }
  const { review, heldBack } = reviewed.data;
  if (review.readOnly) return serviceError('forbidden', "Only the team's head coach or athletic director can do this.");
  if (review.kind !== 'use_league_plan' || review.unavailable !== null || heldBack === null) {
    return serviceError('conflict', NOT_HELD_BACK);
  }
  if (review.confirmation !== confirmation) return serviceError('conflict', REVIEW_CHANGED);

  const { error } = await db.rpc('use_league_plan', {
    p_team_id: teamId,
    p_subscription_id: heldBack.id,
    p_expected_updated_at: heldBack.updatedAt,
  });
  if (!error) return serviceOk(null);
  if (hintOf(error) === 'plan_changed') return serviceError('conflict', REVIEW_CHANGED);
  return concurrentWriteRefusal<null>(error) ?? failed(teamId, actorUserId, error);
}
