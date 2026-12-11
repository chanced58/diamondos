/** A player whose goals and notes the viewer may open from `/goals`. */
export interface GoalsChoice {
  playerId: string;
  firstName: string;
  lastName: string;
  jerseyNumber: string | null;
  /** Primary position; null when unknown or not read (a player's or parent's own list). */
  position: string | null;
}

export type GoalsLanding =
  | { kind: 'redirect'; playerId: string }
  | { kind: 'pick'; choices: GoalsChoice[] }
  | { kind: 'empty' };

/**
 * Where `/goals` takes the viewer. Coaches and staff (`seesEveryPlayer`) always
 * get the list, so they can pick; a player or a parent with exactly one choice
 * (themselves, or their one child) goes straight to it.
 */
export function goalsLanding(choices: GoalsChoice[], seesEveryPlayer: boolean): GoalsLanding {
  if (choices.length === 0) return { kind: 'empty' };
  if (choices.length === 1 && !seesEveryPlayer) return { kind: 'redirect', playerId: choices[0].playerId };
  const sorted = [...choices].sort(
    (a, b) => a.lastName.localeCompare(b.lastName) || a.firstName.localeCompare(b.firstName),
  );
  return { kind: 'pick', choices: sorted };
}
