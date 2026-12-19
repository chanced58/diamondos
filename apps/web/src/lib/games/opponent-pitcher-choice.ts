/**
 * The start forms' opposing-pitcher pick, shared by the client form
 * (`OpponentPitcherFields`) and the server helper
 * (`opponent-starting-pitcher.ts`). Kept free of server imports: the helper
 * reaches `server-only` modules, which a client component must not pull in.
 */

/** `opponentPitcherId` value for someone not on their roster. */
export const NEW_OPPONENT_PITCHER = '__new__';

export interface OpponentPitcherOption {
  id: string;
  name: string;
}
