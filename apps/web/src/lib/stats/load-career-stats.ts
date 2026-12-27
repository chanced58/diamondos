import type { SupabaseClient } from '@supabase/supabase-js';
import {
  getCareerEventsForUser,
  getImportedPlayerStats,
  getPlayerIdsForUser,
  type ImportedPlayerSeasonStats,
} from '@baseball/database';
import { buildLineupsByGameId } from './lineups';
import { careerStatsGames, computeCareerStats, type CareerLine, type CareerSeasonLine } from './career-stats';

export interface LoadedCareerStats {
  /** Null when no scored game has the player in it. */
  career: CareerLine | null;
  seasons: CareerSeasonLine[];
  imported: ImportedPlayerSeasonStats[];
}

/**
 * Career batting and pitching for every players.id this user owns, across all their teams,
 * plus their imported seasons, which count on their own when nothing was scored here. `db` is the service role, since RLS on
 * game_events is per team: the caller must have authorized the viewer.
 */
export async function loadCareerStats(
  db: SupabaseClient,
  userId: string,
  firstName: string,
  lastName: string,
): Promise<LoadedCareerStats> {
  const [rows, playerIds] = await Promise.all([getCareerEventsForUser(db, userId), getPlayerIdsForUser(db, userId)]);
  // An empty id list would drop the query's player filter and return everyone's imported rows.
  const importedRead = playerIds.length > 0 ? getImportedPlayerStats(db, null, { playerIds }) : Promise.resolve([]);
  if (rows.length === 0) return { career: null, seasons: [], imported: await importedRead };

  const [imported, lineupsByGameId] = await Promise.all([
    importedRead,
    buildLineupsByGameId(db, careerStatsGames(rows), { strict: true }),
  ]);
  return { ...computeCareerStats(rows, lineupsByGameId, new Set(playerIds), firstName, lastName), imported };
}
