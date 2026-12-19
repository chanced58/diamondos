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
  /** The game's typed opponent name, used to create their team. */
  opponentName: string;
  /** Saves a new opponent player on the device (`addNewOpponentPitcher`). */
  addLocalPitcher: (args: {
    opponentTeamId: string;
    firstName: string;
    lastName: string;
    jerseyNumber: string;
    placeholderGameId?: string;
  }) => Promise<{ ok: true; opponentPlayerId: string } | { ok: false; message: string }>;
  /**
   * Creates and links the game's opponent team on the server (online only),
   * resolving to its id. Throws when it can't (offline, refused).
   */
  createOpponentTeam: (name: string) => Promise<string>;
  /** Turns a createOpponentTeam failure into the message the scorer sees. */
  describeCreateTeamError: (error: unknown) => string;
}

export type ResolvedOpponentPitcher = { ok: true; opponentPlayerId: string } | { ok: false; message: string };

/**
 * The opponent_players id for the choice. A roster pick is used as is; a new
 * pitcher is saved on the device under their team. A game with no opponent
 * team on the device (a regular game whose opponent was only typed in) gets
 * one created on the server first, which needs a connection.
 */
export async function resolveOpponentStartingPitcher(
  choice: OpponentPitcherChoice,
  deps: ResolveOpponentPitcherDeps,
): Promise<ResolvedOpponentPitcher> {
  if (choice.kind === 'roster') return { ok: true, opponentPlayerId: choice.opponentPlayerId };

  let opponentTeamId = deps.opponentTeamId;
  if (!opponentTeamId) {
    // A league game's opponent is always the other team's league roster
    // record; without it on the device there is nothing to add to.
    if (deps.leagueGameId) {
      return { ok: false, message: "The other team's roster isn't on this device yet. Sync and try again." };
    }
    const name = deps.opponentName.trim();
    if (!name) return { ok: false, message: 'Set the opponent on this game before starting it.' };
    try {
      opponentTeamId = await deps.createOpponentTeam(name);
    } catch (error) {
      return { ok: false, message: deps.describeCreateTeamError(error) };
    }
  }

  return deps.addLocalPitcher({
    opponentTeamId,
    firstName: choice.firstName,
    lastName: choice.lastName,
    jerseyNumber: choice.jerseyNumber,
    ...(deps.leagueGameId ? { placeholderGameId: deps.leagueGameId } : {}),
  });
}

/**
 * What the scorer is told when their team couldn't be created. Reads an
 * `ApiError`'s `kind` without importing the client, so this module stays pure.
 */
export function describeCreateOpponentTeamError(error: unknown): string {
  const kind = typeof error === 'object' && error !== null ? (error as { kind?: unknown }).kind : undefined;
  if (kind === 'offline' || kind === 'timeout' || kind === 'not_configured') {
    return "Their team isn't set up on this game yet, and adding their pitcher sets it up online. Connect and try again, or set up their roster on the web first.";
  }
  if (kind === 'forbidden') {
    return "Only a coach can set up the other team. Ask a coach to add their roster, then pick their pitcher.";
  }
  const message = error instanceof Error && error.message ? error.message : null;
  return message ?? "Couldn't set up the other team. Try again.";
}
