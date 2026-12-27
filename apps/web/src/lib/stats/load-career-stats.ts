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
  career: CareerLine;
  seasons: CareerSeasonLine[];
  imported: ImportedPlayerSeasonStats[];
}

/**
 * Career batting and pitching for every players.id this user owns, across all their teams;
 * null when no scored game has them in it. `db` is the service role, since RLS on
 * game_events is per team: the caller must have authorized the viewer.
 */
export async function loadCareerStats(
  db: SupabaseClient,
  userId: string,
  firstName: string,
  lastName: string,
): Promise<LoadedCareerStats | null> {
  const [rows, playerIds] = await Promise.all([getCareerEventsForUser(db, userId), getPlayerIdsForUser(db, userId)]);
  if (rows.length === 0) return null;

  const [imported, lineupsByGameId] = await Promise.all([
    getImportedPlayerStats(db, null, { playerIds }),
    buildLineupsByGameId(db, careerStatsGames(rows), { strict: true }),
  ]);
  return { ...computeCareerStats(rows, lineupsByGameId, new Set(playerIds), firstName, lastName), imported };
}
