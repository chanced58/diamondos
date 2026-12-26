import { AdvanceReason } from '@baseball/shared';

/** Why a runner moved up: a steal, or one of the advance reasons the Advance sheet offers. */
export type AdvanceChoice =
  | 'steal'
  | AdvanceReason.WILD_PITCH
  | AdvanceReason.PASSED_BALL
  | AdvanceReason.ON_PLAY
  | AdvanceReason.ERROR;

/** One runner's move as the Advance sheet records it (4 = he scored). */
export interface AdvanceMove {
  runnerId: string;
  fromBase: 1 | 2 | 3;
  toBase: 2 | 3 | 4;
  choice: AdvanceChoice;
  /** The fielder charged, for an advance on an error. */
  errorBy?: number;
}

/**
 * The bases a runner now on `currentBase` could have gone on to on the same
 * play: each base ahead up to, not including, the first one a runner holds;
 * home only when nobody is in the way.
 */
export function fartherBases(currentBase: 2 | 3, occupied: ReadonlyArray<1 | 2 | 3>): Array<3 | 4> {
  const bases: Array<3 | 4> = [];
  for (let base = currentBase + 1; base <= 4; base++) {
    if (base < 4 && occupied.includes(base as 3)) break;
    bases.push(base as 3 | 4);
  }
  return bases;
}
