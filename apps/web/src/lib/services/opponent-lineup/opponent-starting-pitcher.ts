import type { SupabaseClient } from '@supabase/supabase-js';
import { addOpponentStartingPitcherInputSchema } from '@baseball/shared';
import { createNewOpponentPitcher } from '@/lib/games/opponent-starting-pitcher';
import { invalidInput, serviceError, serviceOk, type ServiceResult } from '../result';
import { authorizeGameStart } from '../games/authorize';

/**
 * Adds the other team's starting pitcher, typed in at the mobile start, for
 * anyone who may start the game (coaches, scorekeepers, league staff on a
 * league game's home row). The phone saves a new pitcher on the device when
 * it can, and comes here when it can't: the game has no opponent team yet (a
 * regular game whose opponent was only typed in, so this creates and links
 * one named after it) or the scorer isn't a coach, whom RLS keeps off a
 * team's own opponent roster. Only ever the game's own opponent team, and on
 * a league game only an unknown player of it.
 *
 * A retry with the same name and jersey gets the player the first call added.
 */
export async function addOpponentStartingPitcher(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<{ opponentTeamId: string; opponentPlayerId: string }>> {
  const parsed = addOpponentStartingPitcherInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { gameId, firstName, lastName, jerseyNumber } = parsed.data;

  const auth = await authorizeGameStart(db, actorUserId, gameId);
  if (!auth.ok) return auth;
  const game = auth.data;
  if (game.status !== 'scheduled' && game.status !== 'in_progress') {
    return serviceError('conflict', 'Game is not in a schedulable state.');
  }
  const leagueGameId = (game.league_game_id as string | null | undefined) ?? null;

  const team = await ensureOpponentTeam(db, actorUserId, {
    gameId,
    teamId: game.team_id as string,
    opponentName: (game.opponent_name as string | null) ?? null,
    opponentTeamId: (game.opponent_team_id as string | null) ?? null,
    leagueGameId,
  });
  if (!team.ok) return team;

  const created = await createNewOpponentPitcher(
    db,
    { gameId, opponentTeamId: team.data, leagueGameId },
    { kind: 'new', firstName, lastName, jerseyNumber },
  );
  if (!created.ok) return serviceError(created.code, created.error);
  return serviceOk({ opponentTeamId: team.data, opponentPlayerId: created.opponentPlayerId });
}

/** The game's opponent team, created and linked (named after the game's opponent) when it has none. */
async function ensureOpponentTeam(
  db: SupabaseClient,
  actorUserId: string,
  game: { gameId: string; teamId: string; opponentName: string | null; opponentTeamId: string | null; leagueGameId: string | null },
): Promise<ServiceResult<string>> {
  if (game.opponentTeamId) return serviceOk(game.opponentTeamId);
  // A league game's opponent is the other team's league roster record, set by the league.
  if (game.leagueGameId) return serviceError('conflict', "This league game has no opponent roster yet.");
  const name = game.opponentName?.trim();
  if (!name) return serviceError('conflict', 'Set the opponent on this game before starting it.');

  const { data: created, error: insertError } = await db
    .from('opponent_teams')
    .insert({ team_id: game.teamId, name, created_by: actorUserId })
    .select('id')
    .single();
  if (insertError || !created) {
    console.error(`[addOpponentStartingPitcher] game=${game.gameId} opponent team insert failed:`, insertError);
    return serviceError('failed', 'Failed to set up the other team.');
  }
  const createdId = (created as { id: string }).id;

  // Linked only while the game still has no team, so two scorers starting at
  // once end up on one team: the loser drops theirs and takes the winner's.
  const { data: linked, error: linkError } = await db
    .from('games')
    .update({ opponent_team_id: createdId })
    .eq('id', game.gameId)
    .is('opponent_team_id', null)
    .select('id');
  if (linkError) {
    await db.from('opponent_teams').delete().eq('id', createdId);
    console.error(`[addOpponentStartingPitcher] game=${game.gameId} opponent team link failed:`, linkError);
    return serviceError('failed', 'Failed to set up the other team.');
  }
  if (((linked ?? []) as unknown[]).length > 0) return serviceOk(createdId);

  await db.from('opponent_teams').delete().eq('id', createdId);
  const { data: current, error: readError } = await db
    .from('games')
    .select('opponent_team_id')
    .eq('id', game.gameId)
    .maybeSingle();
  const currentId = (current as { opponent_team_id: string | null } | null)?.opponent_team_id ?? null;
  if (readError || !currentId) {
    console.error(`[addOpponentStartingPitcher] game=${game.gameId} opponent team re-read failed:`, readError);
    return serviceError('failed', 'Failed to set up the other team.');
  }
  return serviceOk(currentId);
}
