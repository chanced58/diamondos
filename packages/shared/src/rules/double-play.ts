/**
 * What a scorer records with a double play so every replay places the other
 * runners (applyDoublePlayToRunners in rules/play-runners).
 *
 * A ground-ball double play forces the runners: on a 6-4-3 with runners on
 * 1st and 2nd the runner from 2nd takes 3rd. A caught line drive or fly ball
 * forces nobody, so the other runners hold. Whether a runner left on 3rd
 * scored can't be told from the play (the batter's out can remove the force,
 * and with one out a tag can be a time play, OBR 5.09(b)(6)), so the scorer
 * answers it and the double play carries the answer: one event, one write.
 */

const CAUGHT_TRAJECTORIES = new Set(['line_drive', 'fly_ball', 'pop_up']);

type RunnersOnBase = { first: string | null; second: string | null; third: string | null };

/** Whether a double play with this trajectory forced the runners: a caught ball doesn't. */
export function doublePlayForcesRunners(trajectory: string | undefined): boolean {
  return !(trajectory !== undefined && CAUGHT_TRAJECTORIES.has(trajectory));
}

/**
 * The runner the scorer must place after a double play retiring the batter
 * and the runner from `runnerOutBase`: the runner on 3rd when he wasn't the
 * one put out. Ask "Did he score?" before recording.
 */
export function doublePlayRunnerOnThird(
  runnersOnBase: RunnersOnBase,
  runnerOutBase: 1 | 2 | 3 | undefined,
): string | null {
  if (runnerOutBase === undefined || runnerOutBase === 3) return null;
  return runnersOnBase.third;
}

/** The DOUBLE_PLAY payload fields for the runners other than the batter. */
export interface DoublePlayRunnerFields {
  runnerOutBase?: 1 | 2 | 3;
  forcedRunnersAdvance?: true;
  runnerFromThirdScored?: boolean;
}

/**
 * The runner fields of a double play recorded from `runnersOnBase` (before
 * the play). `runnerFromThirdScored` is the scorer's answer, used only when
 * doublePlayRunnerOnThird names a runner.
 */
export function doublePlayRunnerFields(
  runnersOnBase: RunnersOnBase,
  runnerOutBase: 1 | 2 | 3 | undefined,
  forcesRunners: boolean,
  runnerFromThirdScored?: boolean,
): DoublePlayRunnerFields {
  if (runnerOutBase === undefined) return {};
  const fields: DoublePlayRunnerFields = { runnerOutBase };
  if (forcesRunners) fields.forcedRunnersAdvance = true;
  if (doublePlayRunnerOnThird(runnersOnBase, runnerOutBase) !== null && runnerFromThirdScored !== undefined) {
    fields.runnerFromThirdScored = runnerFromThirdScored;
  }
  return fields;
}
