import { formatFieldingSequence } from '../constants/baseball';
import type { OutKind } from './batted-ball';

/**
 * What the scorer is recording, with what is known when the suggestions are
 * shown: the kind of out and the fielder who first touched the ball, or the
 * base a runner started from.
 */
export type FieldingSuggestionInput =
  | { play: 'out'; outKind: OutKind | null; firstFielder: number | null }
  | { play: 'sac_fly' | 'sac_bunt' | 'double_play'; firstFielder: number | null }
  | { play: 'triple_play' }
  /** `atBase` is where he was put out, when known; without it, the usual base for a hit. */
  | { play: 'runner_thrown_out'; fromBase: 1 | 2 | 3; atBase?: 2 | 3 | 4; firstFielder: number | null }
  | { play: 'caught_stealing' | 'runner_out'; fromBase: 1 | 2 | 3 };

const FIRST_BASE = 3;
const CATCHER = 2;
const THIRD_BASE = 5;
const MIDDLE_INFIELDERS = [6, 4];
const OUTFIELDERS = [7, 8, 9];

/** The standard ground-ball double play started by each fielder. */
const DOUBLE_PLAY_BY_FIELDER: Record<number, number[]> = {
  1: [1, 6, 3],
  3: [3, 6, 3],
  4: [4, 6, 3],
  5: [5, 4, 3],
  6: [6, 4, 3],
};
const DOUBLE_PLAYS_WITHOUT_FIELDER = [[6, 4, 3], [4, 6, 3], [5, 4, 3]];

const BUNTS_WITHOUT_FIELDER = [[1, 3], [2, 3], [5, 3]];

/** Caught stealing (or a runner picked up between bases) by the base he left. */
const STEAL_PLAYS_BY_BASE: Record<1 | 2 | 3, number[][]> = {
  1: [[2, 4], [2, 6]],
  2: [[2, 5], [2, 6]],
  3: [[2], [1, 2]],
};

/** The cutoff man on a relay: the shortstop for left and centre, the second baseman for right. */
function cutoffFor(outfielder: number): number {
  return outfielder === 9 ? 4 : 6;
}

function groundout(firstFielder: number): number[][] {
  if (firstFielder === FIRST_BASE) return [[FIRST_BASE], [FIRST_BASE, 1]];
  return [[firstFielder, FIRST_BASE]];
}

function sacBunt(firstFielder: number | null): number[][] {
  if (firstFielder === null) return BUNTS_WITHOUT_FIELDER;
  if (firstFielder === FIRST_BASE) return [[FIRST_BASE, 4], [FIRST_BASE]];
  return [[firstFielder, FIRST_BASE]];
}

/** At 2nd either middle infielder covers; one who fielded the ball may tag the base himself. */
function thrownOutAtSecond(firstFielder: number): number[][] {
  const throws = MIDDLE_INFIELDERS.filter((fielder) => fielder !== firstFielder).map((fielder) => [firstFielder, fielder]);
  return MIDDLE_INFIELDERS.includes(firstFielder) ? [...throws, [firstFielder]] : throws;
}

function runnerThrownOut(fromBase: 1 | 2 | 3, atBase: 2 | 3 | 4 | undefined, firstFielder: number | null): number[][] {
  if (firstFielder === null) return [];
  // On a hit, a runner from 1st is thrown out going to 3rd; from 2nd or 3rd, at home.
  const base = atBase ?? (fromBase === 1 ? 3 : 4);
  if (base === 2) return thrownOutAtSecond(firstFielder);
  const baseFielder = base === 3 ? THIRD_BASE : CATCHER;
  // He covers the base himself: an unassisted tag, with no throw to credit.
  if (firstFielder === baseFielder) return [[firstFielder]];
  const direct = [firstFielder, baseFielder];
  if (!OUTFIELDERS.includes(firstFielder)) return [direct];
  return [direct, [firstFielder, cutoffFor(firstFielder), baseFielder]];
}

function suggestionsFor(input: FieldingSuggestionInput): number[][] {
  switch (input.play) {
    case 'out':
      if (input.outKind === null || input.firstFielder === null) return [];
      return input.outKind === 'groundout' ? groundout(input.firstFielder) : [[input.firstFielder]];
    case 'sac_fly':
      return input.firstFielder === null ? [] : [[input.firstFielder]];
    case 'sac_bunt':
      return sacBunt(input.firstFielder);
    case 'double_play': {
      if (input.firstFielder === null) return DOUBLE_PLAYS_WITHOUT_FIELDER;
      const play = DOUBLE_PLAY_BY_FIELDER[input.firstFielder];
      return play ? [play] : [];
    }
    case 'triple_play':
      return [];
    case 'runner_thrown_out':
      return runnerThrownOut(input.fromBase, input.atBase, input.firstFielder);
    case 'caught_stealing':
    case 'runner_out':
      return STEAL_PLAYS_BY_BASE[input.fromBase];
  }
}

/**
 * The common fielding sequences for a play, likeliest first (at most three).
 * Offered as one-tap choices; the scorer can always enter another by hand.
 */
export function suggestFieldingSequences(input: FieldingSuggestionInput): number[][] {
  return suggestionsFor(input).map((sequence) => [...sequence]);
}

const SINGLE_FIELDER_PREFIX: Record<OutKind, (fielder: number) => string> = {
  groundout: (fielder) => `${fielder}U`,
  flyout: (fielder) => `F${fielder}`,
  lineout: (fielder) => `L${fielder}`,
  popout: (fielder) => `P${fielder}`,
};

/**
 * A sequence as a scorebook writes it: "6-4-3" with throws, and for one
 * fielder the kind of out — "F8", "L6", "P4", or "3U" for an unassisted
 * groundout. Without a kind a lone fielder is just his number.
 */
export function fieldingSequenceLabel(sequence: readonly number[], outKind?: OutKind | null): string {
  if (sequence.length === 1 && outKind) return SINGLE_FIELDER_PREFIX[outKind](sequence[0]);
  return formatFieldingSequence([...sequence]);
}
