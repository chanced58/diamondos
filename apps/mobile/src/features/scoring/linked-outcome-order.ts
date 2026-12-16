import type { RunnerOutcome } from './PitchInput';

/**
 * The order a sacrifice's linked runner outcomes are written in: every
 * advance and run first, then the runners put out. On a time play the prompt
 * records a sacrifice only when the run scored before the third out (OBR
 * 5.08(a)), so the run must come before the out in the log for every replay
 * (game state, line score, stats, game history, MaxPreps) to count it, as
 * the RBI on the play does. Off a time play the order changes nothing.
 */
export function sacrificeOutcomeOrder(outcomes: RunnerOutcome[]): RunnerOutcome[] {
  return [
    ...outcomes.filter((o) => o.kind !== 'thrown_out'),
    ...outcomes.filter((o) => o.kind === 'thrown_out'),
  ];
}
