import type { SupabaseClient } from '@supabase/supabase-js';
import { visibleOpponentRoster } from '@baseball/shared';
import { isLeagueRosterRecord } from '@/lib/services/opponent-lineup/context';
import { NEW_OPPONENT_PITCHER, type OpponentPitcherOption } from './opponent-pitcher-choice';

/**
 * The other team's starting pitcher, which a game needs before it starts
 * (web Start Game and League Games' Start scoring, as the mobile start
 * wizard). Without it every pitch of their first half is attributed to
 * nobody, so their pitcher's count and line start short.
 *
 * The start forms send `opponentPitcherId`: one of their players, or
 * `NEW_OPPONENT_PITCHER` with `opponentPitcherJersey` / `…FirstName` /
 * `…LastName` for someone not on their roster. The start action then makes
 * that player their lineup's P (`applyOpponentStartingPitcher`) and records
 * them on their side of GAME_START.
 */

export { NEW_OPPONENT_PITCHER, type OpponentPitcherOption };

const NAME_MAX = 60;
const JERSEY_MAX = 4;

export type OpponentPitcherChoice =
  | { kind: 'roster'; opponentPlayerId: string }
  | { kind: 'new'; firstName: string; lastName: string; jerseyNumber: string };

/** The start form's choice; null when the form named none (an older client). */
export function opponentPitcherChoiceFromFormData(formData: FormData): OpponentPitcherChoice | null {
  const picked = String(formData.get('opponentPitcherId') ?? '').trim();
  if (!picked) return null;
  if (picked !== NEW_OPPONENT_PITCHER) return { kind: 'roster', opponentPlayerId: picked };
  const field = (name: string) => String(formData.get(name) ?? '').trim();
  return {
    kind: 'new',
    firstName: field('opponentPitcherFirstName'),
    lastName: field('opponentPitcherLastName'),
    jerseyNumber: field('opponentPitcherJersey'),
  };
}

/** "#12 Sam Lee", "#12", "Sam Lee", or "Unknown player" for an unnamed placeholder. */
export function opponentPitcherOptionName(player: {
  first_name: string | null;
  last_name: string | null;
  jersey_number: string | null;
}): string {
  const name = `${player.first_name ?? ''} ${player.last_name ?? ''}`.trim();
  const jersey = player.jersey_number?.trim();
  if (name) return jersey ? `#${jersey} ${name}` : name;
  return jersey ? `#${jersey}` : 'Unknown player';
}

interface PitcherGame {
  gameId: string;
  opponentTeamId: string | null;
  /** The league game this row is a book of; null for a normal game. */
  leagueGameId: string | null;
}

interface OpponentPlayerRow {
  id: string;
  first_name: string | null;
  last_name: string | null;
  jersey_number: string | null;
  placeholder_game_id: string | null;
  is_fill_in: boolean | null;
}

/**
 * Their players this game may pick (`visibleOpponentRoster`), by name, and the
 * one their lineup already marks P, preselected. Empty when the game has no
 * opponent team yet (the start creates one, so the form asks for a new pitcher).
 */
export async function loadOpponentPitcherOptions(
  db: SupabaseClient,
  game: PitcherGame,
): Promise<{ options: OpponentPitcherOption[]; selectedId: string | null }> {
  if (!game.opponentTeamId) return { options: [], selectedId: null };

  const [playersResult, lineupResult] = await Promise.all([
    db
      .from('opponent_players')
      .select('id, first_name, last_name, jersey_number, placeholder_game_id, is_fill_in')
      .eq('opponent_team_id', game.opponentTeamId)
      .eq('is_active', true)
      .order('last_name', { ascending: true }),
    db
      .from('opponent_game_lineups')
      .select('opponent_player_id')
      .eq('game_id', game.gameId)
      .eq('starting_position', 'pitcher'),
  ]);
  if (playersResult.error) {
    console.error(`[opponent-starting-pitcher] game=${game.gameId} roster read failed:`, playersResult.error);
  }
  if (lineupResult.error) {
    console.error(`[opponent-starting-pitcher] game=${game.gameId} lineup read failed:`, lineupResult.error);
  }

  const players = visibleOpponentRoster(
    ((playersResult.data ?? []) as OpponentPlayerRow[]).map((row) => ({
      ...row,
      placeholderGameId: row.placeholder_game_id,
      isFillIn: row.is_fill_in,
    })),
    game.leagueGameId,
  );
  const options = players.map((player) => ({ id: player.id, name: opponentPitcherOptionName(player) }));
  const lineupPitcherId =
    ((lineupResult.data ?? []) as { opponent_player_id: string }[])[0]?.opponent_player_id ?? null;
  const selectedId = options.some((option) => option.id === lineupPitcherId) ? lineupPitcherId : null;
  return { options, selectedId };
}

export const OPPONENT_PITCHER_REQUIRED = "Choose the other team's starting pitcher before starting the game.";

/**
 * Settles their starting pitcher and makes them their lineup's P (clearing P
 * from anyone else), returning the opponent_players id GAME_START records.
 *
 * With no choice in the form, a P their lineup already holds counts (set on
 * the opponent lineup page); with neither, the start is refused. A roster pick
 * must be a player of the game's opponent team the game may pick; a new
 * pitcher needs a name or jersey number, except on a league game, where they
 * become an unknown player of it (matched after the game). A league roster
 * record outside a league game takes no new players.
 *
 * Callers authorize first; `db` is the service-role client.
 */
export async function applyOpponentStartingPitcher(
  db: SupabaseClient,
  game: PitcherGame,
  choice: OpponentPitcherChoice | null,
): Promise<{ ok: true; opponentPlayerId: string } | { ok: false; error: string }> {
  const { gameId, opponentTeamId, leagueGameId } = game;
  if (!opponentTeamId) return { ok: false, error: 'Set the opponent on this game before starting it.' };

  const { data: lineupRows, error: lineupError } = await db
    .from('opponent_game_lineups')
    .select('id, opponent_player_id, starting_position')
    .eq('game_id', gameId);
  if (lineupError) {
    console.error(`[opponent-starting-pitcher] game=${gameId} lineup read failed:`, lineupError);
    return { ok: false, error: "Failed to load the other team's lineup." };
  }
  const rows = (lineupRows ?? []) as { id: string; opponent_player_id: string; starting_position: string | null }[];

  let pitcherId: string;
  if (!choice) {
    const lineupPitcher = rows.find((row) => row.starting_position === 'pitcher');
    if (!lineupPitcher) return { ok: false, error: OPPONENT_PITCHER_REQUIRED };
    // Held to the rules of a pick: a P since deactivated doesn't start.
    const checked = await checkRosterPitcher(db, game, lineupPitcher.opponent_player_id);
    if (!checked.ok) return { ok: false, error: OPPONENT_PITCHER_REQUIRED };
    return { ok: true, opponentPlayerId: lineupPitcher.opponent_player_id };
  }
  if (choice.kind === 'roster') {
    const checked = await checkRosterPitcher(db, game, choice.opponentPlayerId);
    if (!checked.ok) return checked;
    pitcherId = choice.opponentPlayerId;
  } else {
    const created = await createNewOpponentPitcher(db, { gameId, opponentTeamId, leagueGameId }, choice);
    if (!created.ok) return { ok: false, error: created.error };
    pitcherId = created.opponentPlayerId;
  }

  const marked = await markLineupPitcher(db, gameId, rows, pitcherId);
  if (!marked.ok) return marked;
  return { ok: true, opponentPlayerId: pitcherId };
}

async function checkRosterPitcher(
  db: SupabaseClient,
  game: PitcherGame,
  opponentPlayerId: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { data, error } = await db
    .from('opponent_players')
    .select('id, placeholder_game_id, is_fill_in')
    .eq('id', opponentPlayerId)
    .eq('opponent_team_id', game.opponentTeamId)
    .eq('is_active', true)
    .maybeSingle();
  if (error) {
    console.error(`[opponent-starting-pitcher] game=${game.gameId} pitcher=${opponentPlayerId} read failed:`, error);
    return { ok: false, error: "Failed to load the other team's pitcher." };
  }
  const row = data as { placeholder_game_id: string | null; is_fill_in: boolean | null } | null;
  const pickable =
    row !== null &&
    visibleOpponentRoster([{ placeholderGameId: row.placeholder_game_id, isFillIn: row.is_fill_in }], game.leagueGameId)
      .length === 1;
  return pickable ? { ok: true } : { ok: false, error: "Choose their starting pitcher from the other team's roster." };
}

export type NewOpponentPitcherResult =
  | { ok: true; opponentPlayerId: string }
  | { ok: false; code: 'invalid' | 'conflict' | 'failed'; error: string };

/**
 * Adds someone not on their roster as their starting pitcher, or reuses the
 * player a refused start already added with the same name and jersey. Shared
 * by the web start and the mobile route (`addOpponentStartingPitcher`).
 */
export async function createNewOpponentPitcher(
  db: SupabaseClient,
  game: PitcherGame & { opponentTeamId: string },
  choice: Extract<OpponentPitcherChoice, { kind: 'new' }>,
): Promise<NewOpponentPitcherResult> {
  const firstName = choice.firstName.trim();
  const lastName = choice.lastName.trim();
  const jerseyNumber = choice.jerseyNumber.trim();
  if (firstName.length > NAME_MAX || lastName.length > NAME_MAX) {
    return { ok: false, code: 'invalid', error: 'Name is too long.' };
  }
  if (jerseyNumber.length > JERSEY_MAX) return { ok: false, code: 'invalid', error: 'Jersey number is too long.' };
  if (!game.leagueGameId && !firstName && !lastName && !jerseyNumber) {
    return { ok: false, code: 'invalid', error: "Enter their pitcher's name or jersey number." };
  }
  if (!game.leagueGameId) {
    const rosterRecord = await isLeagueRosterRecord(db, game.opponentTeamId);
    if (!rosterRecord.ok) return { ok: false, code: 'failed', error: rosterRecord.error };
    if (rosterRecord.data) {
      return {
        ok: false,
        code: 'conflict',
        error: "This team's roster comes from the league. Choose their pitcher from it.",
      };
    }
  }

  // A start refused after the pitcher was added is retried with the same
  // entry: reuse that player rather than adding them twice. Only an entry
  // that names someone; a blank unknown player matches no one.
  if (firstName || lastName || jerseyNumber) {
    const existing = await findSamePitcher(db, game, { firstName, lastName, jerseyNumber });
    if (!existing.ok) return { ok: false, code: 'failed', error: existing.error };
    if (existing.opponentPlayerId) return { ok: true, opponentPlayerId: existing.opponentPlayerId };
  }

  const { data, error } = await db
    .from('opponent_players')
    .insert({
      opponent_team_id: game.opponentTeamId,
      first_name: firstName,
      last_name: lastName,
      jersey_number: jerseyNumber || null,
      primary_position: 'pitcher',
      // Every player added on a league game is an unknown player of it.
      ...(game.leagueGameId ? { placeholder_game_id: game.leagueGameId } : {}),
    })
    .select('id')
    .single();
  if (error || !data) {
    console.error(`[opponent-starting-pitcher] game=${game.gameId} new pitcher insert failed:`, error);
    return { ok: false, code: 'failed', error: "Failed to add the other team's pitcher." };
  }
  return { ok: true, opponentPlayerId: (data as { id: string }).id };
}

/** An active player of their team this game may pick with exactly this name and jersey. */
async function findSamePitcher(
  db: SupabaseClient,
  game: PitcherGame & { opponentTeamId: string },
  choice: { firstName: string; lastName: string; jerseyNumber: string },
): Promise<{ ok: true; opponentPlayerId: string | null } | { ok: false; error: string }> {
  const { data, error } = await db
    .from('opponent_players')
    .select('id, first_name, last_name, jersey_number, placeholder_game_id, is_fill_in')
    .eq('opponent_team_id', game.opponentTeamId)
    .eq('is_active', true)
    .eq('first_name', choice.firstName)
    .eq('last_name', choice.lastName);
  if (error) {
    console.error(`[opponent-starting-pitcher] game=${game.gameId} same-pitcher read failed:`, error);
    return { ok: false, error: "Failed to load the other team's roster." };
  }
  const match = visibleOpponentRoster(
    ((data ?? []) as OpponentPlayerRow[]).map((row) => ({
      ...row,
      placeholderGameId: row.placeholder_game_id,
      isFillIn: row.is_fill_in,
    })),
    game.leagueGameId,
  ).find((row) => (row.jersey_number?.trim() ?? '') === choice.jerseyNumber);
  return { ok: true, opponentPlayerId: match?.id ?? null };
}

/** Their lineup's P becomes `pitcherId`: anyone else loses it, and a pitcher not batting gets a row with no slot. */
async function markLineupPitcher(
  db: SupabaseClient,
  gameId: string,
  rows: { id: string; opponent_player_id: string; starting_position: string | null }[],
  pitcherId: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const fail = (step: string, error: unknown) => {
    console.error(`[opponent-starting-pitcher] game=${gameId} ${step} failed:`, error);
    return { ok: false as const, error: "Failed to save the other team's starting pitcher." };
  };

  // The new P is written first, so a failure leaves the old one in place.
  const own = rows.find((row) => row.opponent_player_id === pitcherId);
  if (!own) {
    const { error } = await db.from('opponent_game_lineups').insert({
      game_id: gameId,
      opponent_player_id: pitcherId,
      batting_order: null,
      is_starter: true,
      starting_position: 'pitcher',
    });
    if (error) return fail('adding the P', error);
  } else if (own.starting_position !== 'pitcher') {
    const { error } = await db.from('opponent_game_lineups').update({ starting_position: 'pitcher' }).eq('id', own.id);
    if (error) return fail('marking the P', error);
  }

  const staleIds = rows
    .filter((row) => row.starting_position === 'pitcher' && row.opponent_player_id !== pitcherId)
    .map((row) => row.id);
  if (staleIds.length > 0) {
    const { error } = await db.from('opponent_game_lineups').update({ starting_position: null }).in('id', staleIds);
    if (error) return fail('clearing the old P', error);
  }
  return { ok: true };
}
