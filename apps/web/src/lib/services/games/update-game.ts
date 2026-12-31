import type { SupabaseClient } from '@supabase/supabase-js';
import { formatDate, formatTime, updateGameInputSchema, leagueGameControlRefusal, teamAlertResult, type TeamAlertProblem, type TeamAlertResult } from '@baseball/shared';
import { postEventAlert } from '@/app/(app)/messages/notify';
import { ensureTournamentOpponentTeam } from '@/lib/games/tournament-opponent-team';
import { resolveGameTimeZone } from '@/lib/games/game-time-zone';
import { invalidInput, serviceError, serviceOk, type ServiceResult } from '../result';
import {
  isActiveTeamCoach,
  isOpponentTeamAvailable,
  isPlatformAdmin,
  resolveGameSchedule,
  venueColumns,
} from './game-form-helpers';
import { gameLimitRefusal } from './game-limit';

/**
 * Edits a game's opponent, time, location, venue and notes. Platform admins
 * and the team's active coaches may. Once play has started the opponent can't
 * go back to TBD — that would orphan the game's events and stats. A league
 * game's row is edited from League Games (`updateLeagueGame`), never here. With
 * `notifyTeam`, a new time or place is posted to the team's announcement channel.
 */
export async function updateGame(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<{ gameId: string } & TeamAlertResult>> {
  const parsed = updateGameInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const input = parsed.data;

  const { data: game } = await db
    .from('games')
    .select('team_id, status, time_zone, tournament_id, league_game_id, latitude, longitude, place_id, scheduled_at, venue_name, address')
    .eq('id', input.gameId)
    .maybeSingle();
  if (!game) return serviceError('not_found', 'Game not found.');
  const teamId = game.team_id as string;

  const allowed = (await isPlatformAdmin(db, actorUserId)) || (await isActiveTeamCoach(db, actorUserId, teamId));
  if (!allowed) return serviceError('forbidden', 'Only coaches can edit games.');
  const refusal = leagueGameControlRefusal('edit', game as { status: string; league_game_id: string | null });
  if (refusal) return serviceError('conflict', refusal);

  if (input.opponentTbd && (game.status === 'in_progress' || game.status === 'completed')) {
    return serviceError('conflict', 'Cannot clear the opponent on a game that has started or completed.');
  }

  let opponentTeamId: string | null = null;
  if (!input.opponentTbd && input.opponentTeamId) {
    const available = await isOpponentTeamAvailable(db, teamId, input.opponentTeamId);
    if (!available.ok) return available;
    if (!available.data) {
      return serviceError('invalid', 'Selected opponent team not found or not accessible.');
    }
    opponentTeamId = input.opponentTeamId;
  }

  // As on create: a typed-in tournament opponent (a bracket slot being filled
  // in) gets an opponent team record so its roster syncs to the scorer.
  if (!input.opponentTbd && !opponentTeamId && game.tournament_id) {
    const ensured = await ensureTournamentOpponentTeam(db, {
      teamId,
      opponentName: input.opponentName!,
      userId: actorUserId,
    });
    if ('error' in ensured) return serviceError('failed', ensured.error);
    opponentTeamId = ensured.opponentTeamId;
  }

  // Without new venue coordinates the game keeps the zone it was scheduled in.
  // While its place is unchanged, the typed time is read in the zone the edit
  // form showed it in: the saved zone, else (a game saved before zones were
  // recorded, which web and mobile show in the editor's zone) the device's. So
  // an untouched save keeps the start time, and records the venue's zone.
  const savedZone = game.time_zone as string | null;
  const enteredIn = keepsSavedPlace(input.venue, game)
    ? resolveGameTimeZone({
        latitude: null,
        longitude: null,
        existingTimeZone: savedZone,
        browserTimeZone: input.deviceTimeZone,
      })
    : undefined;
  const schedule = resolveGameSchedule(input, savedZone, enteredIn);
  if (!schedule.ok) return schedule;

  const { data: saved, error } = await db
    .from('games')
    .update({
      opponent_name: input.opponentTbd ? null : input.opponentName,
      opponent_team_id: input.opponentTbd ? null : opponentTeamId,
      scheduled_at: schedule.data.scheduledAt,
      time_zone: schedule.data.timeZone,
      location_type: input.locationType,
      neutral_home_team: input.locationType === 'neutral' ? (input.neutralHomeTeam ?? 'us') : null,
      ...venueColumns(input.venue),
      notes: input.notes,
      updated_at: new Date().toISOString(),
    })
    .eq('id', input.gameId)
    .select('status')
    .maybeSingle();
  const limitRefusal = gameLimitRefusal(error);
  if (limitRefusal) return limitRefusal;
  if (error) {
    console.error(`[updateGame] game=${input.gameId} actor=${actorUserId} update failed:`, error);
    return serviceError('failed', `Failed to update game: ${error.message}`);
  }

  const { scheduledAt, timeZone } = schedule.data;
  const moved =
    Date.parse(scheduledAt) !== Date.parse(game.scheduled_at as string) ||
    Object.entries(venueColumns(input.venue)).some(
      ([column, value]) => value !== ((game as Record<string, unknown>)[column] ?? null),
    );
  // The saved row's status: the game may have been cancelled while it was being edited.
  const status = saved?.status ?? game.status;
  let alertProblem: TeamAlertProblem | null = null;
  if (input.notifyTeam && moved && status === 'scheduled') {
    const venue = input.venue ? `, ${venueLabel(input.venue)}` : '';
    const matchup = input.opponentTbd ? 'Game (opponent TBD)' : `Game vs. ${input.opponentName}`;
    const msg = `📅 ${matchup} has changed: ${formatDate(scheduledAt, timeZone)} at ${formatTime(scheduledAt, timeZone)}${venue}`;
    alertProblem = await postEventAlert(db, teamId, actorUserId, msg);
  }

  return serviceOk({ gameId: input.gameId, ...teamAlertResult(alertProblem) });
}

/** The venue with its address, which is what changed when a field keeps its name. */
function venueLabel(venue: { name: string; address: string | null }): string {
  return venue.address && venue.address !== venue.name ? `${venue.name} (${venue.address})` : venue.name;
}

/** Whether the submitted venue has the game's saved coordinates (or, like it, none). */
function keepsSavedPlace(
  venue: { latitude: number | null; longitude: number | null } | null,
  game: { latitude?: unknown; longitude?: unknown },
): boolean {
  return (
    (venue?.latitude ?? null) === (game.latitude ?? null) &&
    (venue?.longitude ?? null) === (game.longitude ?? null)
  );
}
