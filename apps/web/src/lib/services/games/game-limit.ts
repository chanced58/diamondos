import type { SupabaseClient } from '@supabase/supabase-js';
import { FREE_GAME_LIMIT } from '@baseball/shared';
import { serviceError, type ServiceResult } from '../result';

/**
 * The yearly game limit of a team without `unlimited_games` (Free:
 * `FREE_GAME_LIMIT`). The database holds the rule and does the counting
 * (`20270104000005_game_limit_ignores_resets.sql`, a trigger on `games`), since coaches
 * may write games directly; services only turn its refusal into words.
 */

/** HINT of the database's refusal (`private.guard_team_game_limit`); DETAIL is the full year. */
const GAME_LIMIT_HINT = 'game_limit_reached';

/** The `conflict` a game write refused at the limit answers with; null for any other error. */
export function gameLimitRefusal(error: unknown): ServiceResult<never> | null {
  if (typeof error !== 'object' || error === null) return null;
  const { hint, details } = error as { hint?: unknown; details?: unknown };
  if (hint !== GAME_LIMIT_HINT) return null;
  const year = typeof details === 'string' && details ? details : 'that year';
  return serviceError(
    'conflict',
    `This team's plan includes ${FREE_GAME_LIMIT} games a year, and ${year} is full. Upgrade to add more.`,
  );
}

export interface GameUsage {
  used: number;
  limit: number;
  year: number;
}

/** The games a team has used of its limit in a year; null when it has none, or when the read fails (logged). */
export async function loadGameUsage(db: SupabaseClient, teamId: string, year: number): Promise<GameUsage | null> {
  const { data, error } = await db.rpc('team_game_usage', { p_team_id: teamId, p_year: year });
  if (error) {
    console.error(`[game-limit] usage read failed team=${teamId} year=${year}:`, error);
    return null;
  }
  return typeof data === 'number' ? { used: data, limit: FREE_GAME_LIMIT, year } : null;
}

/** "7 of 10 games used in 2026", with a nudge once the year is full. */
export function gameUsageText({ used, limit, year }: GameUsage): string {
  const text = `${used} of ${limit} games used in ${year}`;
  return used >= limit ? `${text}. Upgrade to add more.` : text;
}
