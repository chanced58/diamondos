import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getRosterAccess, seesEveryPlayer } from '@/lib/roster-access';
import { listDevelopmentPlayers } from '@/lib/services/player-development/development-players';
import type { GoalsChoice } from './goals-landing';

export interface GoalsChoices {
  choices: GoalsChoice[];
  seesEveryPlayer: boolean;
}

/**
 * The players on `teamId` whose goals and notes the viewer may open: every
 * active player for coaches and staff (`seesEveryPlayer`), else the viewer's
 * own roster row and linked children (`listDevelopmentPlayers`, which also
 * holds them to the team's plan). Null when the read failed.
 */
export async function loadGoalsChoices(
  db: SupabaseClient,
  userId: string,
  teamId: string,
): Promise<GoalsChoices | null> {
  const access = await getRosterAccess(db, teamId, userId);
  if (seesEveryPlayer(access)) {
    const { data, error } = await db
      .from('players')
      .select('id, first_name, last_name, jersey_number, primary_position')
      .eq('team_id', teamId)
      .eq('is_active', true)
      .order('last_name');
    if (error) {
      console.error(`[goals] players read failed team=${teamId} user=${userId}:`, error.message);
      return null;
    }
    const choices = (data ?? []).map((row) => ({
      playerId: row.id as string,
      firstName: row.first_name as string,
      lastName: row.last_name as string,
      jerseyNumber: jerseyText(row.jersey_number),
      position: (row.primary_position as string | null) ?? null,
    }));
    return { choices, seesEveryPlayer: true };
  }

  const result = await listDevelopmentPlayers(db, userId);
  if (!result.ok) return null;
  const ownPlayers = result.data.players.filter((player) => player.teamId === teamId);
  if (ownPlayers.length === 0) return { choices: [], seesEveryPlayer: false };

  // The rows above are already authorized: read just their jersey and
  // position on this team, so a parent choosing between children sees both.
  const { data, error } = await db
    .from('players')
    .select('id, jersey_number, primary_position')
    .eq('team_id', teamId)
    .in('id', ownPlayers.map((player) => player.playerId));
  if (error) {
    console.error(`[goals] own players read failed team=${teamId} user=${userId}:`, error.message);
    return null;
  }
  const details = new Map((data ?? []).map((row) => [row.id as string, row]));
  const choices = ownPlayers.map((player) => {
    const row = details.get(player.playerId);
    return {
      playerId: player.playerId,
      firstName: player.firstName,
      lastName: player.lastName,
      jerseyNumber: jerseyText(row?.jersey_number),
      position: (row?.primary_position as string | null | undefined) ?? null,
    };
  });
  return { choices, seesEveryPlayer: false };
}

function jerseyText(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value);
}
