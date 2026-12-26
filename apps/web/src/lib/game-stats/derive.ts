/**
 * Pure game-stats derivation helpers shared by the stats page and the game
 * exports. No React, no Supabase — only event replay over a lineup, so every
 * consumer computes identically.
 */
import { EventType, POSITION_PLACEHOLDER_PREFIX, deriveFieldingStats, type GameEvent } from '@baseball/shared';

export { POSITION_PLACEHOLDER_PREFIX };

export const DB_TO_POSITION: Record<string, string> = {
  pitcher: 'P', catcher: 'C', first_base: '1B', second_base: '2B',
  third_base: '3B', shortstop: 'SS', left_field: 'LF', center_field: 'CF',
  right_field: 'RF', designated_hitter: 'DH', infield: 'IF', outfield: 'OF',
  utility: 'UTIL',
};

// Position abbreviation → standard defensive position number
export const ABBR_TO_NUM: Record<string, number> = {
  P: 1, C: 2, '1B': 3, '2B': 4, '3B': 5, SS: 6, LF: 7, CF: 8, RF: 9,
};

// Reverse map: position number → abbreviation. Used to label placeholder
// fielding-stat rows when no real player is assigned to a position.
const POSITION_NAME_BY_NUM: Record<number, string> = {
  1: 'P', 2: 'C', 3: '1B', 4: '2B', 5: '3B', 6: 'SS', 7: 'LF', 8: 'CF', 9: 'RF',
};

export type FieldingStatRow = {
  playerId: string;
  playerName: string;
  position: string;
  putouts: number;
  assists: number;
  errors: number;
};

export type LineupEntry = {
  playerId: string;
  battingOrder: number;
  startingPosition: string | null;
  player: { id: string | null; firstName: string; lastName: string; jerseyNumber: number | null };
};

/** One game: `deriveFieldingStats` groups events by game, and these all belong to it. */
const THIS_GAME = 'game';

/**
 * The fielding lines of one team in one game: everyone credited with a
 * putout, an assist or an error, plus a "Position 3B" row for chances at a
 * position nobody was assigned to. `forOpponent` reads the other team's.
 */
export function computeFieldingStats(
  events: Record<string, unknown>[],
  teamLineup: LineupEntry[],
  isHome: boolean,
  playerNameMap: Map<string, { name: string; position: string }>,
  forOpponent = false,
): FieldingStatRow[] {
  const startingPositions = new Map<number, string>();
  for (const entry of teamLineup) {
    const position = entry.startingPosition ? ABBR_TO_NUM[entry.startingPosition] : undefined;
    if (position) startingPositions.set(position, entry.playerId);
  }

  const stats = deriveFieldingStats(
    events.map((event) => ({ ...event, game_id: THIS_GAME })) as unknown as GameEvent[],
    [],
    new Map([[THIS_GAME, { isHome, forOpponent, startingPositions }]]),
  );

  return Array.from(stats.values())
    .filter((s) => s.putouts + s.assists + s.errors > 0)
    .map(({ playerId, putouts, assists, errors }) => {
      if (playerId.startsWith(POSITION_PLACEHOLDER_PREFIX)) {
        const position = Number(playerId.slice(POSITION_PLACEHOLDER_PREFIX.length));
        const abbr = POSITION_NAME_BY_NUM[position] ?? String(position);
        return { playerId, playerName: `Position ${abbr}`, position: abbr, putouts, assists, errors };
      }
      const info = playerNameMap.get(playerId);
      return { playerId, playerName: info?.name ?? 'Unknown', position: info?.position ?? '', putouts, assists, errors };
    });
}

/** Steals and times caught stealing per player of ours, from plays and imported GameChanger lines. */
export function computeBaserunningStats(
  events: Record<string, unknown>[],
  ourPlayerIds: Set<string>,
): Record<string, { sb: number; cs: number }> {
  const result: Record<string, { sb: number; cs: number }> = {};
  const credit = (playerId: unknown, sb: number, cs: number) => {
    if (typeof playerId !== 'string' || !ourPlayerIds.has(playerId) || sb + cs === 0) return;
    const row = (result[playerId] ??= { sb: 0, cs: 0 });
    row.sb += sb;
    row.cs += cs;
  };
  for (const event of events) {
    const payload = (event.payload ?? {}) as Record<string, unknown>;
    if (event.event_type === EventType.STOLEN_BASE) credit(payload.runnerId, 1, 0);
    else if (event.event_type === EventType.CAUGHT_STEALING) credit(payload.runnerId, 0, 1);
    else if (event.event_type === EventType.IMPORTED_PLAYER_LINE) {
      const batting = payload.batting as { sb?: number; cs?: number } | null | undefined;
      credit(payload.playerId, batting?.sb ?? 0, batting?.cs ?? 0);
    }
  }
  return result;
}
