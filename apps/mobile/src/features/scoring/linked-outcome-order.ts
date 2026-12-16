import type { RunnerOutcome } from './PitchInput';

/**
 * The linked runner outcomes a sacrifice records, in the order they are
 * written: every advance and counted run first, then the runners put out,
 * then any run that crossed after the third out.
 *
 * On a time play (a runner out ends the inning while runs cross, OBR
 * 5.08(a)) the scorer answers per crossing runner, by starting base, whether
 * his run beat the out (`scoredBeforeThirdOut`). A run that did is written
 * before the out, so every replay (game state, line score, stats, game
 * history, MaxPreps) counts it, as the RBI on the play does. A run that
 * didn't becomes an advance home marked `afterThirdOut`, which records no
 * SCORE and so counts nowhere — including a runner from 3rd whose run the
 * play would otherwise score by default. Off a time play the order changes
 * nothing.
 */
export function sacrificeOutcomeOrder(
  outcomes: RunnerOutcome[],
  scoredBeforeThirdOut?: Partial<Record<1 | 2 | 3, boolean>>,
): RunnerOutcome[] {
  const isLate = (o: RunnerOutcome) => o.kind !== 'thrown_out' && scoredBeforeThirdOut?.[o.fromBase] === false;
  const late: RunnerOutcome[] = outcomes
    .filter(isLate)
    .map(({ runnerId, fromBase }) => ({ runnerId, fromBase, kind: 'advanced', toBase: 4, afterThirdOut: true }));
  return [
    ...outcomes.filter((o) => o.kind !== 'thrown_out' && !isLate(o)),
    ...outcomes.filter((o) => o.kind === 'thrown_out'),
    ...late,
  ];
}
