import { EMPTY_FIELD_PLAY, hardHitField, undoThrow, type FieldPlayState, type HardHitAnswer } from '@baseball/shared';

/** Results that store no hard-hit answer: a home run always counts as hard hit, a sacrifice bunt never does. */
const RESULTS_WITHOUT_HARD_HIT_ANSWER: ReadonlySet<string> = new Set(['home_run', 'sacrifice_bunt']);

/** Hits that save who first touched the ball. Nobody fields a home run. */
const HITS_WITH_FIRST_FIELDER: ReadonlySet<string> = new Set(['single', 'double', 'triple']);

/**
 * Where the ball went, who first touched a hit and whether it was hard hit,
 * for the play's event. Each is left out when not recorded. An answer given
 * before the play turned into a home run or a sacrifice bunt is dropped. The
 * fielders of any other play are its throws, which the caller adds.
 */
export function battedBallExtra(input: {
  play: FieldPlayState;
  hardHit: HardHitAnswer;
  result: string;
}): Record<string, unknown> {
  const { play: { location, firstFielder }, hardHit, result } = input;
  const savesFirstFielder =
    location !== null && firstFielder !== null && HITS_WITH_FIRST_FIELDER.has(result);
  return {
    ...(location ? { sprayX: location.sprayX, sprayY: location.sprayY } : {}),
    ...(savesFirstFielder ? { fieldingSequence: [firstFielder] } : {}),
    ...hardHitField(RESULTS_WITHOUT_HARD_HIT_ANSWER.has(result) ? null : hardHit),
  };
}

/**
 * The play starting over from the first fielder or, given the throws the
 * scorer left, with exactly those: none after a Skip, so nobody is credited.
 */
export function withThrowsFrom(play: FieldPlayState, throws?: readonly number[]): FieldPlayState {
  if (throws) return { ...play, sequence: [...throws] };
  return { ...play, sequence: play.firstFielder === null ? [] : [play.firstFielder] };
}

/** The play with no field to show it on: only the throws are left. */
export function withoutField(play: FieldPlayState): FieldPlayState {
  return { ...EMPTY_FIELD_PLAY, sequence: play.sequence };
}

/**
 * What the field does on each step of a ball in play: taps pick the first
 * fielder until the fielding play order, where they add throws. It is locked
 * on the questions asked after the throws, and cleared only on the first step.
 */
export function fieldControls(steps: {
  pendingResult: string | null;
  fieldingSequencePending: boolean;
  errorPending: boolean;
  sacChoicePending: boolean;
  fcRunnerOutPending: boolean;
}): { taps: 'first_fielder' | 'throws'; locked: boolean; canClear: boolean } {
  const { pendingResult, fieldingSequencePending, errorPending, sacChoicePending, fcRunnerOutPending } = steps;
  const locked = sacChoicePending || fcRunnerOutPending;
  return {
    taps: fieldingSequencePending ? 'throws' : 'first_fielder',
    locked,
    canClear: pendingResult === null && !fieldingSequencePending && !errorPending && !locked,
  };
}

/** Undo in the fielding play order. On the field the first fielder stays; on the grid anyone goes. */
export function undoFielding(sequence: readonly number[], fieldShowing: boolean): number[] {
  return fieldShowing ? undoThrow(sequence) : sequence.slice(0, -1);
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
