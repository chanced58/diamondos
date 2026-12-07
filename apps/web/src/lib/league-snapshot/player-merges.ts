import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * A league admin's combine of a duplicate player record (source) into a kept
 * player (target), for every season (`seasons` null, now and later) or the
 * named snapshot seasons. See CLAUDE.md LeaguePlayerCombine.
 */
export interface PlayerMergeRow {
  id: string;
  sourcePlayerId: string;
  targetPlayerId: string;
  seasons: string[] | null;
}

function coversSeason(merge: PlayerMergeRow, season: string): boolean {
  return merge.seasons === null || merge.seasons.includes(season);
}

/**
 * Duplicate id → final kept id for one season, chains resolved (A → B and
 * B → C gives A → C). The database refuses cycles; one found anyway is left
 * out (logged) rather than followed forever.
 */
export function mergeMapForSeason(merges: readonly PlayerMergeRow[], season: string): Map<string, string> {
  const direct = new Map<string, string>();
  for (const merge of merges) {
    if (coversSeason(merge, season)) direct.set(merge.sourcePlayerId, merge.targetPlayerId);
  }
  const resolved = new Map<string, string>();
  for (const source of direct.keys()) {
    const seen = new Set<string>([source]);
    let current = direct.get(source)!;
    let loops = false;
    while (direct.has(current)) {
      if (seen.has(current)) {
        loops = true;
        break;
      }
      seen.add(current);
      current = direct.get(current)!;
    }
    if (loops || current === source) {
      console.error(`[player-merges] combine chain loops season=${season} player=${source}; ignored`);
      continue;
    }
    resolved.set(source, current);
  }
  return resolved;
}

/** Where `playerId`'s lines count in `season`: the end of its combine chain, else itself. */
export function finalTarget(merges: readonly PlayerMergeRow[], playerId: string, season: string): string {
  return mergeMapForSeason(merges, season).get(playerId) ?? playerId;
}

/**
 * Per-player lines re-keyed by `map`, a duplicate's line merged into the kept
 * player's. Always a new map: callers may share the input with team totals.
 */
export function remapLines<T>(
  lines: ReadonlyMap<string, T>,
  map: ReadonlyMap<string, string>,
  merge: (a: T, b: T) => T,
): Map<string, T> {
  const out = new Map<string, T>();
  for (const [id, line] of lines) {
    const key = map.get(id) ?? id;
    const existing = out.get(key);
    out.set(key, existing === undefined ? line : merge(existing, line));
  }
  return out;
}

/**
 * Opt-outs with each kept player opted out when they or any record combined
 * into them opted out, so a combine never publishes an opted-out line.
 */
export function combinedOptOut(
  optOut: ReadonlyMap<string, boolean>,
  map: ReadonlyMap<string, string>,
): Map<string, boolean> {
  const out = new Map(optOut);
  for (const [source, target] of map) {
    if (optOut.get(source)) out.set(target, true);
    else if (!out.has(target)) out.set(target, false);
  }
  return out;
}

/** The kept players of a map, each once. */
export function mergeTargets(map: ReadonlyMap<string, string>): string[] {
  return [...new Set(map.values())];
}

const PAGE_SIZE = 1000;

/** The league's active (not undone) combines, page by page past the row cap. Throws with the league on a read error. */
export async function loadActiveMerges(db: SupabaseClient, leagueId: string): Promise<PlayerMergeRow[]> {
  const merges: PlayerMergeRow[] = [];
  for (let from = 0; ; ) {
    const { data, error } = await db
      .from('league_player_merges')
      .select('id, source_player_id, target_player_id, seasons')
      .eq('league_id', leagueId)
      .is('undone_at', null)
      .order('id')
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(`load player merges failed (league=${leagueId}): ${error.message}`);
    const page = (data ?? []) as Array<{ id: string; source_player_id: string; target_player_id: string; seasons: string[] | null }>;
    if (page.length === 0) return merges;
    for (const row of page) {
      merges.push({ id: row.id, sourcePlayerId: row.source_player_id, targetPlayerId: row.target_player_id, seasons: row.seasons });
    }
    from += page.length;
  }
}

/**
 * Whether the league's active combines differ from `merges`, read before a
 * rebuild. A combine or undo always adds or removes an id (ids never come
 * back), so the same ids mean nothing changed in between. A rebuild that wrote
 * from combines changed under it rebuilds again, so its stale write never
 * outlives a combine or undo that finished meanwhile.
 */
export async function mergesChangedSince(
  db: SupabaseClient,
  leagueId: string,
  merges: readonly PlayerMergeRow[],
): Promise<boolean> {
  const now = await loadActiveMerges(db, leagueId);
  if (now.length !== merges.length) return true;
  const before = new Set(merges.map((merge) => merge.id));
  return now.some((merge) => !before.has(merge.id));
}
