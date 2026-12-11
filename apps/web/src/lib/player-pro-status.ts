import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Where a user's Player Pro comes from, as `player_pro_status` reports it:
 * their own subscription, a team/league/organization plan or override
 * covering their roster spot, the grace after plan coverage ended, a
 * platform admin's override on the player (either way: `isPro` says which),
 * or none (RosterPlayerPro).
 */
export type PlayerProSource = 'own' | 'roster' | 'grace' | 'override' | 'none';

export interface PlayerProState {
  isPro: boolean;
  source: PlayerProSource;
  /** The covering team, league or organization, for `roster`. */
  sourceName: string | null;
  /** When the grace ends (ISO), for `grace`. */
  graceUntil: string | null;
}

export interface PlayerProStatusRow {
  user_id: string;
  is_pro: boolean;
  source: string;
  source_name: string | null;
  grace_until: string | null;
}

const NOT_PRO: PlayerProState = { isPro: false, source: 'none', sourceName: null, graceUntil: null };
const PRO_SOURCES: ReadonlySet<string> = new Set(['own', 'roster', 'grace']);
const CHUNK_SIZE = 200;

export function toPlayerProState(row: PlayerProStatusRow | undefined): PlayerProState {
  if (row?.source === 'override') {
    return { isPro: row.is_pro === true, source: 'override', sourceName: null, graceUntil: null };
  }
  if (!row || !row.is_pro || !PRO_SOURCES.has(row.source)) return { ...NOT_PRO };
  return {
    isPro: true,
    source: row.source as PlayerProSource,
    sourceName: row.source_name,
    graceUntil: row.grace_until,
  };
}

/** Player Pro of each user, from the one database definition. Throws when the read fails. */
export async function readPlayerProStates(
  db: SupabaseClient,
  userIds: string[],
): Promise<Map<string, PlayerProState>> {
  const unique = [...new Set(userIds)];
  const states = new Map<string, PlayerProState>();
  for (let start = 0; start < unique.length; start += CHUNK_SIZE) {
    const chunk = unique.slice(start, start + CHUNK_SIZE);
    const { data, error } = await db.rpc('player_pro_status', { p_user_ids: chunk });
    if (error) throw new Error(`player_pro_status failed: ${error.message}`);
    const rows = new Map(((data ?? []) as PlayerProStatusRow[]).map((row) => [row.user_id, row]));
    for (const id of chunk) states.set(id, toPlayerProState(rows.get(id)));
  }
  return states;
}

/** A short admin note for Pro that comes from a covering plan or an override, null otherwise. */
export function coverageLabel(state: PlayerProState | undefined): string | null {
  if (state?.source === 'roster') return state.sourceName ? `Included with ${state.sourceName}` : 'Included with a plan';
  if (state?.source === 'grace') return 'In roster grace';
  if (state?.source === 'override') return state.isPro ? 'Included by admin override' : 'Removed by admin override';
  return null;
}
