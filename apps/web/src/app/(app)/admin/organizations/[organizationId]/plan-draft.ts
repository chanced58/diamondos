import { DEFAULT_PLAYER_PRO_GRACE_DAYS, MAX_PLAYER_PRO_GRACE_DAYS, planName, type PlanRecord } from '@baseball/shared';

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

export function label(value: string): string {
  return (value.charAt(0).toUpperCase() + value.slice(1)).replace('_', ' ');
}

/** One line for a plan: tier, status and roster Player Pro when it is on. */
export function planSummary(current: PlanRecord | null): string {
  if (!current) return 'Free (no plan)';
  const base = `${planName(current.tier)} · ${label(current.status)}`;
  if (!current.includesPlayerPro) return base;
  const grace = current.playerProGraceDays ?? DEFAULT_PLAYER_PRO_GRACE_DAYS;
  return `${base} · Player Pro for rosters (${grace}-day grace)`;
}

/**
 * The grace days the Change form sends. Blank leaves the stored value. With the
 * add-on on, anything typed is sent so validation can name a bad value; with it
 * off the field is hidden, so only a valid value is kept and an invalid one is
 * dropped instead of refusing the save over a field the admin can't see.
 */
export function graceDaysForSave(includesPlayerPro: boolean, text: string): number | undefined {
  const trimmed = text.trim();
  if (trimmed === '') return undefined;
  const value = Number(trimmed);
  if (includesPlayerPro) return value;
  return Number.isInteger(value) && value >= 0 && value <= MAX_PLAYER_PRO_GRACE_DAYS ? value : undefined;
}
