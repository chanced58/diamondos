import { hardHitField, type HardHitAnswer } from '@baseball/shared';

/** Results that store no hard-hit answer: a home run always counts as hard hit, a sacrifice bunt never does. */
const RESULTS_WITHOUT_HARD_HIT_ANSWER: ReadonlySet<string> = new Set(['home_run', 'sacrifice_bunt']);

/**
 * Where the ball went and whether it was hard hit, for the play's event. Both
 * are left out when not recorded. An answer given before the play turned into
 * a home run or a sacrifice bunt is dropped.
 */
export function battedBallExtra(input: {
  sprayPoint: { x: number; y: number } | null;
  hardHit: HardHitAnswer;
  result: string;
}): Record<string, unknown> {
  const { sprayPoint, hardHit, result } = input;
  return {
    ...(sprayPoint ? { sprayX: sprayPoint.x, sprayY: sprayPoint.y } : {}),
    ...hardHitField(RESULTS_WITHOUT_HARD_HIT_ANSWER.has(result) ? null : hardHit),
  };
}

/**
 * Whether "In Play" keeps the hard-hit answer a failed save left behind. Only
 * when it resumes a step past the Hard Hit Ball row, where the scorer can't
 * answer again: a plain out that failed from the fielding sequence or from the
 * sacrifice question returns to that step. Every other failed play (double and
 * triple plays, fielder's choices, sacrifices, hits, errors) returns to the
 * result buttons, so its answer is dropped and the next play starts blank.
 */
export function keepsHardHitAnswer(steps: {
  fieldingSequencePending: boolean;
  sacChoicePending: boolean;
}): boolean {
  return steps.fieldingSequencePending || steps.sacChoicePending;
}
