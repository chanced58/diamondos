/**
 * The other team's starting pitcher, which the Start Game wizard requires.
 *
 * Without it every pitch of their first half went unattributed (no
 * opponentPitcherId), so their pitcher's count and line started short. The
 * wizard's "Their starting pitcher" step hands back one of these choices and
 * `resolveOpponentStartingPitcher` turns it into the opponent_players id that
 * GAME_START records on their side.
 */

/** Someone on their roster, or a pitcher typed in at the field. */
export type OpponentPitcherChoice =
  | { kind: 'roster'; opponentPlayerId: string }
  | { kind: 'new'; firstName: string; lastName: string; jerseyNumber: string };

/**
 * True when the choice names a pitcher. A new pitcher needs a name or a jersey
 * number, except on a league game (`allowUnknownPlayer`), where an unknown
 * player is added and matched to their roster after the game.
 */
export function isOpponentPitcherChoiceComplete(
  choice: OpponentPitcherChoice | null,
  allowUnknownPlayer: boolean,
): choice is OpponentPitcherChoice {
  if (!choice) return false;
  if (choice.kind === 'roster') return choice.opponentPlayerId.length > 0;
  if (allowUnknownPlayer) return true;
  return [choice.firstName, choice.lastName, choice.jerseyNumber].some((part) => part.trim().length > 0);
}

export interface ResolveOpponentPitcherDeps {
  /** The game's opponent team on the device; null when it has none yet. */
  opponentTeamId: string | null;
  /** The league game this row is a book of; a new pitcher there is an unknown player of it. */
  leagueGameId: string | null;
  /**
   * Whether this user may write the opponent's roster on a regular game: RLS
   * lets only coaches (head, assistant, athletic director) write a team's own
   * opponent players. A league game's unknown players are open to every
   * scorer, so it doesn't matter there.
   */
  canWriteOpponentRoster: boolean;
  /** Saves a new opponent player on the device (`addNewOpponentPitcher`). */
  addLocalPitcher: (args: {
    opponentTeamId: string;
    firstName: string;
    lastName: string;
    jerseyNumber: string;
    placeholderGameId?: string;
  }) => Promise<{ ok: true; opponentPlayerId: string } | { ok: false; message: string }>;
  /**
   * Adds them on the server (`POST /api/m/v1/games/:id/opponent-starting-pitcher`,
   * open to every scorer; it creates and links the game's opponent team when
   * it has none), resolving to the new player's id. Throws when it can't
   * (offline, refused).
   */
  addServerPitcher: (fields: { firstName: string; lastName: string; jerseyNumber: string }) => Promise<string>;
  /** Turns an addServerPitcher failure into the message the scorer sees. */
  describeServerError: (error: unknown) => string;
}

export type ResolvedOpponentPitcher = { ok: true; opponentPlayerId: string } | { ok: false; message: string };

/**
 * The opponent_players id for the choice. A roster pick is used as is. A new
 * pitcher is saved on the device (works offline) when the device has their
 * team and the user may write it: always on a league game (an unknown player
 * of it), on a regular game for coaches. Otherwise — a regular game whose
 * opponent was only typed in (no opponent team yet), or a scorekeeper, whose
 * device write RLS would refuse — it is added on the server, which needs a
 * connection.
 */
export async function resolveOpponentStartingPitcher(
  choice: OpponentPitcherChoice,
  deps: ResolveOpponentPitcherDeps,
): Promise<ResolvedOpponentPitcher> {
  if (choice.kind === 'roster') return { ok: true, opponentPlayerId: choice.opponentPlayerId };

  const fields = { firstName: choice.firstName, lastName: choice.lastName, jerseyNumber: choice.jerseyNumber };
  if (deps.leagueGameId) {
    // A league game's opponent is always the other team's league roster
    // record; without it on the device there is nothing to add to.
    if (!deps.opponentTeamId) {
      return { ok: false, message: "The other team's roster isn't on this device yet. Sync and try again." };
    }
    return deps.addLocalPitcher({ opponentTeamId: deps.opponentTeamId, ...fields, placeholderGameId: deps.leagueGameId });
  }
  if (deps.opponentTeamId && deps.canWriteOpponentRoster) {
    return deps.addLocalPitcher({ opponentTeamId: deps.opponentTeamId, ...fields });
  }
  try {
    return { ok: true, opponentPlayerId: await deps.addServerPitcher(fields) };
  } catch (error) {
    return { ok: false, message: deps.describeServerError(error) };
  }
}

/**
 * What the scorer is told when the server couldn't add their pitcher. Reads an
 * `ApiError`'s `kind` without importing the client, so this module stays pure.
 */
export function describeAddPitcherError(error: unknown): string {
  const kind = typeof error === 'object' && error !== null ? (error as { kind?: unknown }).kind : undefined;
  if (kind === 'offline' || kind === 'timeout' || kind === 'not_configured') {
    return "Adding a pitcher who isn't on their roster needs a connection for this game. Connect and try again, or pick someone on their roster.";
  }
  if (kind === 'forbidden') return "You can't add players to the other team for this game.";
  const message = error instanceof Error && error.message ? error.message : null;
  return message ?? "Couldn't add their pitcher. Try again.";
}
