import type { PlanRecord } from '@baseball/shared';

/** What the plan editor opens with: the current plan, else Free and Active. */
export function planDraft(current: PlanRecord | null): { tier: string; status: string } {
  return { tier: current?.tier ?? 'free', status: current?.status ?? 'active' };
}
