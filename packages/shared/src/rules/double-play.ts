/**
 * What a scorer records with a double play so every replay moves the other
 * runners (applyDoublePlayToRunners in rules/play-runners).
 *
 * A ground-ball double play forces the runners: on a 6-4-3 with runners on
 * 1st and 2nd the runner from 2nd takes 3rd. A caught line drive or fly ball
 * forces nobody, so the other runners hold. A double play recorded without a
 * trajectory (mobile) counts as a ground ball, by far the usual kind.
 */

import { OUTS_PER_INNING } from '../constants/baseball';

const CAUGHT_TRAJECTORIES = new Set(['line_drive', 'fly_ball', 'pop_up']);

interface DoublePlayGameState {
  outs: number;
  runnersOnBase: { first: string | null; second: string | null; third: string | null };
}

export interface DoublePlayRunnerFields {
  /** Goes on the DOUBLE_PLAY payload: the forced runners move up one base. */
  forcedRunnersAdvance: boolean;
  /** The runner forced home who scores: record a SCORE (no RBI, OBR 9.04(b)(1)) for him after the play. */
  forcedHomeRunnerId: string | null;
}

/**
 * The runner fields of a double play recorded from `state` (the game state
 * before the play) retiring the batter and the runner from `runnerOutBase`.
 */
export function doublePlayRunnerFields(
  state: DoublePlayGameState,
  runnerOutBase: 1 | 2 | 3 | undefined,
  trajectory?: string,
): DoublePlayRunnerFields {
  const forcedRunnersAdvance =
    runnerOutBase !== undefined && !(trajectory !== undefined && CAUGHT_TRAJECTORIES.has(trajectory));
  const { first, second, third } = state.runnersOnBase;
  const runnerFromThirdForced = first !== null && second !== null && third !== null && runnerOutBase !== 3;
  const scores = forcedRunnersAdvance && runnerFromThirdForced && state.outs + 2 < OUTS_PER_INNING;
  return { forcedRunnersAdvance, forcedHomeRunnerId: scores ? third : null };
}
