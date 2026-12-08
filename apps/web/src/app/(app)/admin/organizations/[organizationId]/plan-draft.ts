import { DEFAULT_PLAYER_PRO_GRACE_DAYS, type PlanRecord } from '@baseball/shared';

export interface PlanDraft {
  tier: string;
  status: string;
  includesPlayerPro: boolean;
  playerProGraceDays: number;
}

/** The values the Change form starts from: the current plan, else Free and Active without Player Pro. */
export function planDraft(current: PlanRecord | null): PlanDraft {
  return {
    tier: current?.tier ?? 'free',
    status: current?.status ?? 'active',
    includesPlayerPro: current?.includesPlayerPro ?? false,
    playerProGraceDays: current?.playerProGraceDays ?? DEFAULT_PLAYER_PRO_GRACE_DAYS,
  };
}

function label(value: string): string {
  return (value.charAt(0).toUpperCase() + value.slice(1)).replace('_', ' ');
}

/** One line for a plan: tier, status and roster Player Pro when it is on. */
export function planSummary(current: PlanRecord | null): string {
  if (!current) return 'Free (no plan)';
  const base = `${label(current.tier)} · ${label(current.status)}`;
  if (!current.includesPlayerPro) return base;
  const grace = current.playerProGraceDays ?? DEFAULT_PLAYER_PRO_GRACE_DAYS;
  return `${base} · Player Pro for rosters (${grace}-day grace)`;
}
