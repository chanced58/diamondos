/**
 * Where runners end up after a play — the one rule every consumer that
 * re-derives base state from the event log shares: deriveGameState, batting
 * and pitching stats, opponent batting stats, the line score, game history
 * (and, as a hand-kept copy, the MaxPreps export).
 *
 * A play's per-runner outcomes, when the scorer recorded any, are separate
 * linked BASERUNNER_OUT / BASERUNNER_ADVANCE (+ SCORE for an advance home)
 * events whose `relatedEventId` points at the play. The play's default
 * advance skips those runners; their linked events then place or remove them.
 *
 * Runner values are generic: most consumers track runner ids, pitching stats
 * tracks `{ id, reachedOnError }`. `idOf` reads the id back out.
 */

export type RunnerBase = 1 | 2 | 3;

/** Who is on each base (null = empty). */
export interface Bases<T> {
  first: T | null;
  second: T | null;
  third: T | null;
}

/** A play that moves runners by a default rule. */
export type RunnerPlay = { kind: 'hit'; bases: 1 | 2 | 3 | 4 };

/** The runners on one play whose outcome a linked event records. */
export interface LinkedRunnerOutcomes {
  /** Older linked outs with no `fromBase`, matched by runner id. */
  outRunnerIds: Set<string>;
  /** Older linked advances with no `fromBase`, matched by runner id. */
  advancedRunnerIds: Set<string>;
  /** Starting bases named by linked events. Matched by base, not id: two
   *  runners can share an id, but never a base. */
  overriddenBases: Set<RunnerBase>;
}

/** The runner fields of a BASERUNNER_ADVANCE / BASERUNNER_OUT payload. */
export interface RunnerMove {
  runnerId?: string;
  fromBase?: number;
  toBase?: number;
  relatedEventId?: string;
}

/** An event in either the camelCase domain shape or a snake_case DB row. */
interface EventLike {
  eventType?: string;
  event_type?: string;
  payload?: unknown;
}

const KEY = { 1: 'first', 2: 'second', 3: 'third' } as const;

/** True for 1, 2 or 3. */
function isRunnerBase(base: unknown): base is RunnerBase {
  return base === 1 || base === 2 || base === 3;
}

/**
 * Groups linked BASERUNNER_OUT / BASERUNNER_ADVANCE events by the play they
 * belong to (`relatedEventId`). Pass void/revert-filtered events.
 */
export function collectLinkedRunnerOutcomes(events: Iterable<EventLike>): Map<string, LinkedRunnerOutcomes> {
  const byPlay = new Map<string, LinkedRunnerOutcomes>();
  for (const event of events) {
    const type = event.eventType ?? event.event_type;
    if (type !== 'baserunner_out' && type !== 'baserunner_advance') continue;
    const p = (event.payload ?? {}) as RunnerMove;
    if (!p.relatedEventId || !p.runnerId) continue;
    let entry = byPlay.get(p.relatedEventId);
    if (!entry) {
      entry = { outRunnerIds: new Set(), advancedRunnerIds: new Set(), overriddenBases: new Set() };
      byPlay.set(p.relatedEventId, entry);
    }
    if (isRunnerBase(p.fromBase)) entry.overriddenBases.add(p.fromBase);
    else if (type === 'baserunner_out') entry.outRunnerIds.add(p.runnerId);
    else entry.advancedRunnerIds.add(p.runnerId);
  }
  return byPlay;
}

/** Whether the runner on `base` has a linked outcome on this play. */
export function isRunnerOverridden<T>(
  runner: T,
  base: RunnerBase,
  overrides: LinkedRunnerOutcomes | undefined,
  idOf: (runner: T) => string,
): boolean {
  if (!overrides) return false;
  if (overrides.overriddenBases.has(base)) return true;
  const runnerId = idOf(runner);
  return overrides.outRunnerIds.has(runnerId) || overrides.advancedRunnerIds.has(runnerId);
}

/**
 * The play's default advance: every runner without a linked outcome moves
 * up by the bases the batter took (scoring at 4+), and the batter is placed.
 * `scoring` lists who crossed the plate, lead runner first, the batter last
 * on a home run; `runs` counts them (including a home-run batter with no id).
 * Runners with a linked outcome are left off — their linked events place or
 * remove them.
 */
export function applyPlayToRunners<T>(
  runners: Bases<T>,
  play: RunnerPlay,
  batter: T | null,
  overrides: LinkedRunnerOutcomes | undefined,
  idOf: (runner: T) => string,
): { runners: Bases<T>; scoring: T[]; runs: number } {
  const result: Bases<T> = { first: null, second: null, third: null };
  const scoring: T[] = [];
  let runs = 0;

  for (const base of [3, 2, 1] as const) {
    const runner = runners[KEY[base]];
    if (runner === null || isRunnerOverridden(runner, base, overrides, idOf)) continue;
    const destination = base + play.bases;
    if (destination >= 4) {
      scoring.push(runner);
      runs += 1;
    } else {
      result[KEY[destination as RunnerBase]] = runner;
    }
  }

  if (play.bases === 4) {
    if (batter !== null) scoring.push(batter);
    runs += 1;
  } else {
    result[KEY[play.bases]] = batter;
  }

  return { runners: result, scoring, runs };
}

/**
 * Takes the runner off his base: the named `fromBase` when he is on it; for a
 * linked outcome whose runner the play already dropped, nothing; otherwise
 * the first base holding his id (older events without `fromBase`, and web's
 * history editor, which stores the "Out at" base there). An older move with
 * no runner id can only be matched by base: a standalone one clears its
 * `fromBase`; a linked one clears nothing.
 */
function removeRunner<T>(runners: Bases<T>, move: RunnerMove, idOf: (runner: T) => string): Bases<T> {
  const result = { ...runners };
  const from = move.fromBase;
  if (move.runnerId === undefined) {
    if (isRunnerBase(from) && !move.relatedEventId) result[KEY[from]] = null;
    return result;
  }
  if (isRunnerBase(from)) {
    const onBase = result[KEY[from]];
    if (onBase !== null && idOf(onBase) === move.runnerId) {
      result[KEY[from]] = null;
      return result;
    }
    if (move.relatedEventId) return result;
  }
  for (const base of [1, 2, 3] as const) {
    const onBase = result[KEY[base]];
    if (onBase !== null && idOf(onBase) === move.runnerId) {
      result[KEY[base]] = null;
      break;
    }
  }
  return result;
}

/**
 * A BASERUNNER_ADVANCE: the runner leaves his base (see removeRunner) and is
 * placed on `toBase` as `runnerValue`. An advance home places nothing — the
 * accompanying SCORE event carries the run. A caller replaying a move with no
 * runner id passes a stand-in value so the runner is not lost.
 */
export function applyLinkedAdvance<T>(
  runners: Bases<T>,
  move: RunnerMove,
  runnerValue: T,
  idOf: (runner: T) => string,
): Bases<T> {
  const result = removeRunner(runners, move, idOf);
  if (isRunnerBase(move.toBase)) result[KEY[move.toBase]] = runnerValue;
  return result;
}

/** The runner fields of a DOUBLE_PLAY payload (see rules/double-play). */
export interface DoublePlayMove {
  /** The base the retired runner started from; the batter is the other out. */
  runnerOutBase?: unknown;
  /** A ground-ball double play: the runners the batter forced move up. */
  forcedRunnersAdvance?: unknown;
  /** The scorer's answer for a runner left on 3rd: true = he scored on the play. */
  runnerFromThirdScored?: unknown;
  /** Position numbers, first fielder first: an outfielder's catch can be a sacrifice fly. */
  fieldingSequence?: unknown;
  /** Batted-ball trajectory, when the scorer recorded one. */
  trajectory?: unknown;
}

/** OBR 9.08(d): a sacrifice fly is a ball caught by an outfielder (7-9) or
 *  by an infielder running in the outfield, which a recorded fly ball stands
 *  for. A liner an infielder caught is not one. */
function caughtInTheOutfield(play: DoublePlayMove): boolean {
  if (play.trajectory === 'fly_ball') return true;
  const sequence = play.fieldingSequence;
  if (!Array.isArray(sequence) || sequence.length === 0) return false;
  const first = sequence[0];
  return first === 7 || first === 8 || first === 9;
}

/**
 * A DOUBLE_PLAY: the batter and the runner who started on `runnerOutBase`
 * are out. A runner left on 3rd scores only when the scorer said so
 * (`runnerFromThirdScored`); he is returned in `scoring`, lead runner first,
 * so each caller credits the run with that runner's own state (the play
 * records no separate SCORE). A run on a caught ball (no force) earns the
 * batter an RBI (`runsBattedIn`, OBR 9.04(a)), and when an outfielder made
 * the catch it is a sacrifice fly (`sacrificeFly`: no at-bat, OBR 9.08(d));
 * a run on a ground-ball double play earns no RBI (OBR 9.04(b)(1)). When the
 * play forced the runners
 * (`forcedRunnersAdvance`, a ground ball), every other runner the batter
 * forced moves up one base into an empty base: on a 6-4-3 with runners on
 * 1st and 2nd the runner from 2nd ends on 3rd; a runner on 3rd who held keeps
 * the runners behind him where they were. Older events (no
 * `forcedRunnersAdvance`) only lose the out runner, and an event naming no
 * runner out changes nothing.
 */
export function applyDoublePlayToRunners<T>(
  runners: Bases<T>,
  play: DoublePlayMove,
): { runners: Bases<T>; scoring: T[]; runsBattedIn: number; sacrificeFly: boolean } {
  const result = { ...runners };
  const scoring: T[] = [];
  const outBase = play.runnerOutBase;
  if (!isRunnerBase(outBase)) return { runners: result, scoring, runsBattedIn: 0, sacrificeFly: false };
  result[KEY[outBase]] = null;

  if (runners.third !== null && outBase !== 3 && play.runnerFromThirdScored === true) {
    scoring.push(runners.third);
    result.third = null;
  }
  if (play.forcedRunnersAdvance !== true) {
    const scored = scoring.length > 0;
    return {
      runners: result,
      scoring,
      runsBattedIn: scoring.length,
      sacrificeFly: scored && caughtInTheOutfield(play),
    };
  }

  // The batter forces the runner on 1st, who forces the one on 2nd: a
  // runner is forced while every base behind him is occupied. The runner
  // from 3rd moves only by the scorer's answer above.
  const forcedThrough = runners.first === null ? 0 : runners.second === null ? 1 : 2;
  for (const base of [2, 1] as const) {
    if (base > forcedThrough || base === outBase) continue;
    const destination = KEY[(base + 1) as RunnerBase];
    if (result[destination] !== null) continue;
    result[destination] = runners[KEY[base]];
    result[KEY[base]] = null;
  }
  return { runners: result, scoring, runsBattedIn: 0, sacrificeFly: false };
}

/** A BASERUNNER_OUT: the runner leaves the bases (see removeRunner). The caller counts the out. */
export function applyRunnerOut<T>(runners: Bases<T>, move: RunnerMove, idOf: (runner: T) => string): Bases<T> {
  return removeRunner(runners, move, idOf);
}
