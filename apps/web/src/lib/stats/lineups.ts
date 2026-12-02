import type { SupabaseClient } from '@supabase/supabase-js';
import { weAreHome } from '@baseball/shared';
import type { BattingLineupContext } from '@baseball/shared';
import { IN_CHUNK_SIZE, inChunks } from '@/lib/services/chunked-in';

type GameLike = {
  id: string;
  location_type: string;
  neutral_home_team: string | null;
};

/** The `game_lineups` columns the lineup context needs. */
export interface LineupRow {
  game_id: string;
  player_id: string | null;
  batting_order: number | null;
  is_guest: boolean | null;
  count_toward_stats: boolean | null;
}

/** Rows per `game_lineups` page: at most PostgREST's `max_rows` (1000), so a page is never cut short. */
const LINEUP_PAGE_SIZE = 1000;

/**
 * Build the per-game lineup context used by deriveBattingStats to recover
 * stub batter IDs during our team's half-inning. Reads game_lineups for the
 * given games (chunked by game id and paged, so a long history isn't cut at
 * the server's row cap), validates each row's player_id and batting_order,
 * and pairs the lineup with the home/away inference from each game's location.
 *
 * On a Supabase read failure this logs the error and returns an empty Map —
 * batting stats still derive (without stub recovery) rather than 500ing the
 * page. Callers should treat this context as best-effort, unless they pass
 * `strict`, which throws instead.
 */
export async function buildLineupsByGameId(
  db: SupabaseClient,
  games: GameLike[],
  options: { strict?: boolean } = {},
): Promise<Map<string, BattingLineupContext>> {
  if (games.length === 0) return new Map<string, BattingLineupContext>();

  const gameIds = games.map((g) => g.id);
  let lineupRows: LineupRow[];
  try {
    lineupRows = await inChunks(gameIds, IN_CHUNK_SIZE, (chunk) => readLineupRows(db, chunk));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[stats/lineups] game_lineups query failed for ${gameIds.length} game(s): ${message}`);
    if (options.strict) throw new Error(`game_lineups query failed: ${message}`);
    return new Map<string, BattingLineupContext>();
  }

  return lineupContextsFromRows(games, lineupRows);
}

/** Every `game_lineups` row of the given games, page by page in a stable order. */
async function readLineupRows(db: SupabaseClient, gameIds: string[]): Promise<LineupRow[]> {
  const rows: LineupRow[] = [];
  // Step by the rows returned and stop on an empty page, so a server row cap
  // below LINEUP_PAGE_SIZE neither skips nor drops rows.
  for (let from = 0; ; ) {
    const { data, error } = await db
      .from('game_lineups')
      .select('game_id, player_id, batting_order, is_guest, count_toward_stats')
      .in('game_id', gameIds)
      .order('id')
      .range(from, from + LINEUP_PAGE_SIZE - 1);
    if (error) throw new Error(error.message);
    const page = (data ?? []) as LineupRow[];
    if (page.length === 0) return rows;
    Array.prototype.push.apply(rows, page);
    from += page.length;
  }
}

/**
 * The per-game lineup context from `game_lineups` rows already read (every
 * row of each game): our batting order, home/away, and the guests whose
 * appearances don't count toward stats. Games with neither are left out.
 */
export function lineupContextsFromRows(
  games: GameLike[],
  lineupRows: readonly LineupRow[],
): Map<string, BattingLineupContext> {
  const lineupsByGameId = new Map<string, BattingLineupContext>();
  const byGame = new Map<string, { playerId: string; battingOrder: number }[]>();
  const excludedByGame = new Map<string, Set<string>>();
  for (const row of lineupRows) {
    // Guest appearances flagged count_toward_stats=false should be silently
    // dropped from the home team's batting stats per the league's stat-
    // attribution policy.
    if (row.player_id && row.is_guest && row.count_toward_stats === false) {
      const set = excludedByGame.get(row.game_id) ?? new Set<string>();
      set.add(row.player_id);
      excludedByGame.set(row.game_id, set);
    }
    if (!row.player_id || typeof row.batting_order !== 'number' || row.batting_order <= 0) continue;
    const list = byGame.get(row.game_id) ?? [];
    list.push({ playerId: row.player_id, battingOrder: row.batting_order });
    byGame.set(row.game_id, list);
  }

  for (const g of games) {
    const ourLineup = byGame.get(g.id) ?? [];
    const excludedPlayerIds = excludedByGame.get(g.id);
    if (ourLineup.length === 0 && !excludedPlayerIds) continue;
    lineupsByGameId.set(g.id, {
      ourLineup,
      isHome: weAreHome(g.location_type, g.neutral_home_team),
      ...(excludedPlayerIds ? { excludedPlayerIds } : {}),
    });
  }

  return lineupsByGameId;
}
