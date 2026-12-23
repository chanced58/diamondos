import {
  EventType,
  PitchOutcome,
  type GameEvent,
  type PitchThrownPayload,
  type HitPayload,
  type OutPayload,
  type PitchingChangePayload,
} from '../types/game-event';
import { DEFAULT_STAT_INNINGS, OUTS_PER_INNING } from '../constants/baseball';
import { inPlayOrder } from './event-filters';
import type { CountStat, PitchingStats } from '../types/pitching';
import type { GameChangerPitchingLine } from '../integrations/gamechanger/game-export';
import {
  applyLinkedAdvance,
  applyDoublePlayToRunners,
  applyPlayToRunners,
  applyRunnerOut,
  collectLinkedRunnerOutcomes,
  isRunnerOverridden,
  type Bases,
  type RunnerPlay,
} from '../rules/play-runners';

/** Stands in for an opponent batter with no id (their batting order isn't tracked). Never a stats row. */
const UNTRACKED_BATTER = 'untracked-batter';

/** The events that end a plate appearance: one batter faced for the pitcher who was on the mound. */
const PLATE_APPEARANCE_ENDS: ReadonlySet<string> = new Set([
  EventType.HIT, EventType.OUT, EventType.STRIKEOUT, EventType.DROPPED_THIRD_STRIKE, EventType.WALK,
  EventType.HIT_BY_PITCH, EventType.CATCHER_INTERFERENCE, EventType.FIELD_ERROR, EventType.DOUBLE_PLAY,
  EventType.TRIPLE_PLAY, EventType.SACRIFICE_BUNT, EventType.SACRIFICE_FLY,
]);

// All 12 valid ball-strike counts
const ALL_COUNTS = [
  '0-0', '0-1', '0-2',
  '1-0', '1-1', '1-2',
  '2-0', '2-1', '2-2',
  '3-0', '3-1', '3-2',
] as const;

function makeEmptyCountStats(): Record<string, CountStat> {
  const record: Record<string, CountStat> = {};
  for (const key of ALL_COUNTS) {
    record[key] = { atBats: 0, hits: 0, average: NaN };
  }
  return record;
}

function makeEmptyStats(playerId: string, playerName: string): PitchingStats {
  return {
    playerId,
    playerName,
    gamesAppeared: 0,
    inningsPitchedOuts: 0,
    totalPitches: 0,
    strikes: 0,
    balls: 0,
    strikePercentage: 0,
    firstPitchStrikes: 0,
    firstPitchStrikePercentage: 0,
    threeBallCountPAs: 0,
    threeZeroCountPAs: 0,
    totalPAs: 0,
    threeBallCountPercentage: 0,
    threeZeroCountPercentage: 0,
    battersFaced: 0,
    hitsAllowed: 0,
    runsAllowed: 0,
    earnedRunsAllowed: 0,
    walksAllowed: 0,
    strikeouts: 0,
    hitBatters: 0,
    wildPitches: 0,
    era: Infinity,
    whip: Infinity,
    strikeoutsPerSeven: 0,
    walksPerSeven: 0,
    baByCount: makeEmptyCountStats(),
  };
}

function isStrikeOutcome(outcome: PitchOutcome): boolean {
  return (
    outcome === PitchOutcome.CALLED_STRIKE ||
    outcome === PitchOutcome.SWINGING_STRIKE ||
    outcome === PitchOutcome.FOUL_TIP
  );
}

function isBallOutcome(outcome: PitchOutcome): boolean {
  return (
    outcome === PitchOutcome.BALL ||
    outcome === PitchOutcome.INTENTIONAL_BALL ||
    outcome === PitchOutcome.HIT_BY_PITCH
  );
}

/** A payload's pitcher id: the legacy 'unknown-pitcher' stub and other falsy values are null. */
function normalizePitcherId(id: string | null | undefined): string | null {
  return id && id !== 'unknown-pitcher' ? id : null;
}

/**
 * Whether the team the book belongs to is home, read from one game's plays in
 * play order: its own players go under `pitcherId` and `batterId`, the
 * other team's under `opponentPitcherId` and `opponentBatterId`, and the home
 * team fields in the top half. Null when no play says, or when plays disagree
 * (older logs put both teams' ids under the same keys).
 */
function inferWeAreHome(gameEvents: readonly GameEvent[]): boolean | null {
  let isTop = true;
  let weAreHome: boolean | null = null;
  for (const event of gameEvents) {
    if (((event as { event_type?: string }).event_type ?? event.eventType) === EventType.INNING_CHANGE) {
      isTop = !isTop;
      continue;
    }
    const p = (event.payload ?? {}) as {
      batterId?: string; opponentBatterId?: string; pitcherId?: string; opponentPitcherId?: string;
    };
    const weField = Boolean(normalizePitcherId(p.pitcherId) ?? p.opponentBatterId);
    const weBat = Boolean(normalizePitcherId(p.opponentPitcherId) ?? p.batterId);
    if (weField === weBat) continue;
    const home = weField === isTop;
    if (weAreHome !== null && weAreHome !== home) return null;
    weAreHome = home;
  }
  return weAreHome;
}

/** Returns innings pitched as a decimal (e.g. 6.333... for 19 outs). */
function inningsPitched(outs: number): number {
  return outs / 3;
}

/**
 * A count per `inningsPerGame` innings (ERA, K/7, BB/7), from outs recorded.
 * Infinity with no outs, the reducer's convention; callers that show 0 or
 * '---' instead check the outs first.
 */
export function perGameRate(count: number, outs: number, inningsPerGame: number = DEFAULT_STAT_INNINGS): number {
  const ip = inningsPitched(outs);
  return ip > 0 ? (count * inningsPerGame) / ip : Infinity;
}

/**
 * Recompute every rate stat on `s` from its counting stats, in place. ERA,
 * `strikeoutsPerSeven` and `walksPerSeven` are per `inningsPerGame` innings:
 * the league's regulation game (`getStatInnings`), 7 by default.
 */
export function finalizePitchingRates(s: PitchingStats, inningsPerGame: number = DEFAULT_STAT_INNINGS): void {
  const ip = inningsPitched(s.inningsPitchedOuts);

  // With only imported lines there are pitches but no detail: unknown, not 0%.
  const noPitchRate = s.importedPitches === undefined ? 0 : NaN;
  s.strikePercentage = s.totalPitches > 0 ? s.strikes / s.totalPitches : noPitchRate;
  s.firstPitchStrikePercentage = s.totalPAs > 0 ? s.firstPitchStrikes / s.totalPAs : noPitchRate;
  s.threeBallCountPercentage = s.totalPAs > 0 ? s.threeBallCountPAs / s.totalPAs : noPitchRate;
  s.threeZeroCountPercentage = s.totalPAs > 0 ? s.threeZeroCountPAs / s.totalPAs : noPitchRate;

  if (ip > 0) {
    s.era = perGameRate(s.earnedRunsAllowed, s.inningsPitchedOuts, inningsPerGame);
    s.whip = (s.walksAllowed + s.hitsAllowed) / ip;
    s.strikeoutsPerSeven = perGameRate(s.strikeouts, s.inningsPitchedOuts, inningsPerGame);
    s.walksPerSeven = perGameRate(s.walksAllowed, s.inningsPitchedOuts, inningsPerGame);
  } else {
    s.era = Infinity;
    s.whip = Infinity;
    s.strikeoutsPerSeven = 0;
    s.walksPerSeven = 0;
  }

  // Finalize BA by count averages
  for (const cs of Object.values(s.baByCount)) {
    cs.average = cs.atBats > 0 ? cs.hits / cs.atBats : NaN;
  }
}

/**
 * Whether a pitcher's line has anything to show: pitches thrown, outs
 * recorded or an appearance. An imported GameChanger line carries outs and an
 * appearance but no pitch-level counts, so `totalPitches` alone would hide it.
 */
export function hasPitchingAppearance(
  s: Pick<PitchingStats, 'totalPitches' | 'inningsPitchedOuts' | 'gamesAppeared'>,
): boolean {
  return s.totalPitches > 0 || s.inningsPitchedOuts > 0 || s.gamesAppeared > 0;
}

/** Every pitch thrown: those scored one by one plus imported totals. */
export function pitchesThrown(s: Pick<PitchingStats, 'totalPitches' | 'importedPitches'>): number {
  return s.totalPitches + (s.importedPitches ?? 0);
}

/**
 * `pitchesThrown` for display: "40+" when an imported game had no pitch count,
 * dashes when nothing was counted at all.
 */
export function formatPitchesThrown(
  s: Pick<PitchingStats, 'totalPitches' | 'importedPitches' | 'importedPitchesIncomplete'>,
): string {
  const thrown = pitchesThrown(s);
  if (!s.importedPitchesIncomplete) return String(thrown);
  return thrown > 0 ? `${thrown}+` : '---';
}

/** Which pitches the strike and ball counts cover: all, only those scored one by one, or none (imports have no detail). */
export function pitchDetailScope(s: Pick<PitchingStats, 'totalPitches' | 'importedPitches'>): 'all' | 'scored' | 'none' {
  if (s.importedPitches === undefined) return 'all';
  return s.totalPitches > 0 ? 'scored' : 'none';
}

/** Batters faced in scored and imported games together, undefined when an import didn't say. */
export function battersFacedTotal(s: Pick<PitchingStats, 'totalPAs' | 'importedBattersFaced'>): number | undefined {
  return s.importedBattersFaced === null ? undefined : s.totalPAs + (s.importedBattersFaced ?? 0);
}

/**
 * Batters faced as a GameChanger export gave it, undefined when it didn't.
 * Imports made before a missing value was kept as null stored it as 0, which a
 * pitcher with outs, hits, walks, strikeouts or hit batters can't have.
 */
export function knownBattersFaced(
  { battersFaced, outs, h, bb, so, hbp }: Pick<GameChangerPitchingLine, 'battersFaced' | 'outs' | 'h' | 'bb' | 'so' | 'hbp'>,
): number | undefined {
  if (battersFaced === null) return undefined;
  return battersFaced === 0 && outs + h + bb + so + hbp > 0 ? undefined : battersFaced;
}

/** Format innings pitched as the conventional "6.1" display string. */
export function formatInningsPitched(outs: number): string {
  return `${Math.floor(outs / 3)}.${outs % 3}`;
}

/** Format a batting average (0–1) as ".XXX", or "---" when NaN/undefined. */
export function formatAverage(avg: number): string {
  if (!isFinite(avg) || isNaN(avg)) return '---';
  return avg.toFixed(3).replace(/^0/, '');
}

/**
 * Derive season pitching statistics for all pitchers from an ordered list of
 * game events. Events must be sorted by (game_id, sequence_number) ascending.
 *
 * @param events  All game events for the season (filtered to relevant types).
 * @param players Name lookup map for player IDs.
 * @param inningsPerGame Innings the per-game rates (ERA, K/7, BB/7) use: the
 *   league's `getStatInnings`, else 7.
 * @returns A map from playerId → PitchingStats.
 */
export function derivePitchingStats(
  events: GameEvent[],
  players: { id: string; firstName: string; lastName: string }[],
  inningsPerGame: number = DEFAULT_STAT_INNINGS,
): Map<string, PitchingStats> {
  const nameMap = new Map<string, string>(
    players.map((p) => [p.id, `${p.firstName} ${p.lastName}`]),
  );

  const statsMap = new Map<string, PitchingStats>();

  function getStats(pitcherId: string): PitchingStats {
    if (!statsMap.has(pitcherId)) {
      const name = nameMap.get(pitcherId) ?? 'Unknown';
      statsMap.set(pitcherId, makeEmptyStats(pitcherId, name));
    }
    return statsMap.get(pitcherId)!;
  }

  // Pitchers with an imported line, whose batters faced aren't in any play.
  const importedPitcherIds = new Set<string>();

  // Group events by game_id preserving their sequence order
  const gameMap = new Map<string, GameEvent[]>();
  for (const event of events) {
    const gameId = (event as any).game_id ?? event.gameId;
    if (!gameMap.has(gameId)) gameMap.set(gameId, []);
    gameMap.get(gameId)!.push(event);
  }

  for (const loggedEvents of gameMap.values()) {
    const gameEvents = inPlayOrder(loggedEvents);

    // Track which pitchers appeared in this game
    const appearedThisGame = new Set<string>();

    // Current pitcher on the mound for the active half-inning
    let currentPitcherId: string | null = null;

    // Cache of each side's most recently named starting pitcher, captured from
    // GAME_START and updated by PITCHING_CHANGE. Lets INNING_CHANGE restore
    // currentPitcherId for the new defending team even when subsequent events
    // carry the legacy 'unknown-pitcher' stub or omit pitcherId entirely
    // (which is the failure mode that left the Notus Pirates game's IP blank
    // — see commit a071a02 for the upstream stub removal).
    let homeStartingPitcher: string | null = null;
    let awayStartingPitcher: string | null = null;
    let isTopOfInning = true;

    const weAreHome = inferWeAreHome(gameEvents);

    // Anything stored into currentPitcherId or the side caches must go through
    // normalizePitcherId so a stub never poisons state and then leaks back out
    // via the resolvePitcher fallback.

    // Resolve the pitcher for an event:
    //   • prefer the payload field, but treat the legacy stub
    //     'unknown-pitcher' as missing — same convention as the new emit path
    //     (a071a02) which omits the field entirely
    //   • fall back to currentPitcherId tracked across the replay so out
    //     events without a payload pitcher still attribute to whoever's on
    //     the mound
    // Arrow expression (not a function declaration) so it doesn't trigger
    // `no-inner-declarations` while still closing over currentPitcherId.
    const resolvePitcher = (rawId: string | null | undefined): string | null => {
      const real = normalizePitcherId(rawId);
      return real ?? currentPitcherId;
    };

    // Set by pitch progression when a strikeout is detected via ab.strikes >= 3,
    // so the subsequent explicit STRIKEOUT event can skip redundant stat updates.
    let strikeoutHandledByPitch = false;

    // Set by pitch progression when a walk is detected via ab.balls >= 4,
    // so the subsequent explicit WALK event can skip redundant walksAllowed increment.
    let walkCountedByPitch = false;

    // Set by a hit-by-pitch PITCH_THROWN until the next pitch or plate appearance, so its
    // HIT_BY_PITCH event doesn't count the batter again.
    let hitBatterCountedByPitch = false;

    // ── Base-runner tracking for run attribution to pitchers ────────────────
    // Track runner ID + whether they reached on error for earned run distinction
    type RunnerState = { id: string; reachedOnError: boolean } | null;
    type Runner = NonNullable<RunnerState>;
    let r1: RunnerState = null, r2: RunnerState = null, r3: RunnerState = null;
    const clearRunners = () => { r1 = null; r2 = null; r3 = null; };

    // A hit's linked runner outcomes, and the shared rule that applies them
    // (rules/play-runners — the one deriveGameState uses).
    const linkedOutcomes = collectLinkedRunnerOutcomes(gameEvents as { event_type?: string; payload?: unknown }[]);
    const runnerIdOf = (runner: Runner) => runner.id;
    const currentBases = (): Bases<Runner> => ({ first: r1, second: r2, third: r3 });
    const setBases = (next: Bases<Runner>) => { r1 = next.first; r2 = next.second; r3 = next.third; };
    // Runners a hit left off the bases because a linked outcome records their
    // fate, keyed "<hit id>:<starting base>" — so a linked advance puts the
    // same runner (with his reached-on-error flag) back on base.
    const detachedByPlay = new Map<string, Runner>();
    // Runners an advance took home, keyed by runner id, until the SCORE that
    // credits the run: a SCORE names only the runner, and the advance home
    // has already taken him off the bases with his reached-on-error flag.
    const reachedHome = new Map<string, Runner>();

    /**
     * A play's default runner movement via the shared rule, charging each
     * run to the pitcher. Runners left to a linked outcome are kept under
     * "<play id>:<base>" so the linked advance restores the same runner.
     */
    const movePlayRunners = (play: RunnerPlay, batter: Runner | null, playId: string | undefined) => {
      const overrides = linkedOutcomes.get(playId ?? '');
      const before = currentBases();
      for (const [base, runner] of [[1, before.first], [2, before.second], [3, before.third]] as const) {
        if (runner && isRunnerOverridden(runner, base, overrides, runnerIdOf)) {
          detachedByPlay.set(`${playId}:${base}`, runner);
        }
      }
      const played = applyPlayToRunners(before, play, batter, overrides, runnerIdOf);
      for (const runner of played.scoring) scoreRun(runner);
      setBases(played.runners);
    };

    /**
     * Whose turn at bat an event belongs to. An opponent whose batters aren't
     * tracked has no batter id, so his pitches count under one stand-in: only
     * one batter is up at a time, and every plate appearance's end resets it.
     */
    const batterKey = (p: { batterId?: string; opponentBatterId?: string } | undefined): string =>
      p?.batterId ?? p?.opponentBatterId ?? UNTRACKED_BATTER;

    /**
     * The batter as a runner. A batter with no id goes on base under his event
     * id, the same stand-in deriveGameState gives him, so later moves that
     * name him find him.
     */
    const batterAsRunner = (event: GameEvent, reachedOnError: boolean): Runner => {
      const p = event.payload as { batterId?: string; opponentBatterId?: string } | undefined;
      return { id: p?.batterId ?? p?.opponentBatterId ?? event.id ?? 'unknown', reachedOnError };
    };

    /** Outs on the bases, an automatic out or a triple play: the inning's out count and the pitcher's innings. */
    const creditOuts = (pitcherId: string | null, outs: number): void => {
      outsThisInning += outs;
      if (!pitcherId) return;
      const s = getStats(pitcherId);
      if (!appearedThisGame.has(pitcherId)) {
        appearedThisGame.add(pitcherId);
        s.gamesAppeared += 1;
      }
      s.inningsPitchedOuts += outs;
    };

    // Per-half-inning out count (reset on INNING_CHANGE). Distinct from
    // the cumulative `inningsPitchedOuts` stat; used locally to guard the
    // HIT handler's scoreRun() calls when a fielder's choice whose
    // preceding BASERUNNER_OUT was the 3rd out would otherwise charge the
    // pitcher with runs that never counted. Mirrors deriveGameState's
    // HIT guard in packages/shared/src/utils/game-state.ts.
    let outsThisInning = 0;

    /** Score a single run, checking if the runner reached on error (unearned). */
    const scoreRun = (runner: RunnerState) => {
      if (!currentPitcherId) return;
      const s = getStats(currentPitcherId);
      s.runsAllowed += 1;
      if (!runner?.reachedOnError) s.earnedRunsAllowed += 1;
    };

    /** Score runs without runner context (SCORE events) — conservatively earned. */
    const addRunToPitcher = (count = 1) => {
      if (currentPitcherId && count > 0) {
        const s = getStats(currentPitcherId);
        s.runsAllowed += count;
        s.earnedRunsAllowed += count;
      }
    };

    const forceAdvanceRunners = (batter: RunnerState) => {
      if (r1 && r2 && r3) scoreRun(r3); // bases loaded → runner on 3rd scores
      if (r1 && r2) r3 = r2;
      if (r1) r2 = r1;
      r1 = batter;
    };

    // Per-at-bat state for the current pitcher (reset when batter changes)
    // batterId → { balls, strikes, isFirstPitch, reachedThreeBalls, contactCount }
    const atBatState = new Map<
      string,
      {
        balls: number;
        strikes: number;
        pitchNumber: number; // total pitches seen in this at-bat
        isFirstPitch: boolean;
        reachedThreeBalls: boolean;
        reachedThreeZero: boolean; // first 3 pitches were all balls (3-0 count)
        contactCount: string | null; // count when ball was put in play
      }
    >();

    // We need to correlate IN_PLAY pitch outcomes with subsequent HIT/OUT events.
    // Track the most recent IN_PLAY pitch per batter.
    const pendingContact = new Map<
      string,
      { pitcherId: string; count: string }
    >();

    const resetAtBat = (batterId: string) => {
      atBatState.set(batterId, {
        balls: 0,
        strikes: 0,
        pitchNumber: 0,
        isFirstPitch: true,
        reachedThreeBalls: false,
        reachedThreeZero: false,
        contactCount: null,
      });
    };

    const getAtBat = (batterId: string) => {
      if (!atBatState.has(batterId)) resetAtBat(batterId);
      return atBatState.get(batterId)!;
    };

    for (const event of gameEvents) {
      const etype: string = (event as any).event_type ?? event.eventType;
      const payload = event.payload as any;

      // An imported GameChanger line is a game's totals, not plays; it moves no
      // pitch-level count.
      if (etype === EventType.IMPORTED_PLAYER_LINE) {
        const line = payload?.pitching;
        const playerId = payload?.playerId;
        if (!line || typeof playerId !== 'string') continue;
        importedPitcherIds.add(playerId);
        const s = getStats(playerId);
        s.importedPitches = (s.importedPitches ?? 0) + line.pitches;
        // Zero pitches means the export had no count, not that none were thrown.
        if (!line.pitches) s.importedPitchesIncomplete = true;
        const faced = knownBattersFaced(line);
        s.importedBattersFaced =
          faced === undefined || s.importedBattersFaced === null ? null : (s.importedBattersFaced ?? 0) + faced;
        s.inningsPitchedOuts += line.outs;
        s.hitsAllowed += line.h;
        s.runsAllowed += line.r;
        s.earnedRunsAllowed += line.er;
        s.walksAllowed += line.bb;
        s.strikeouts += line.so;
        s.hitBatters += line.hbp;
        s.wildPitches += line.wp;
        if (!appearedThisGame.has(playerId)) {
          appearedThisGame.add(playerId);
          s.gamesAppeared += 1;
        }
        continue;
      }

      if (PLATE_APPEARANCE_ENDS.has(etype)) {
        const pitcherId = resolvePitcher(payload?.pitcherId ?? payload?.opponentPitcherId);
        if (pitcherId) {
          const s = getStats(pitcherId);
          s.battersFaced = (s.battersFaced ?? 0) + 1;
        }
        if (etype !== EventType.HIT_BY_PITCH) hitBatterCountedByPitch = false;
      }

      // ── Pitching change / game start → update current pitcher ──────────
      if (etype === EventType.PITCHING_CHANGE) {
        const p = payload as PitchingChangePayload;
        const newPitcherId = normalizePitcherId(p.newPitcherId);
        // The team in the field changes its pitcher, unless the one coming out
        // is the batting team's: a coach may record his next pitcher early,
        // while his team bats. Game History names no outgoing pitcher, so there
        // the recorded side decides. INNING_CHANGE restores each side's from here.
        const outgoing = normalizePitcherId(p.outgoingPitcherId);
        const fieldingPitcher: string | null = isTopOfInning ? homeStartingPitcher : awayStartingPitcher;
        const battingPitcher: string | null = isTopOfInning ? awayStartingPitcher : homeStartingPitcher;
        const outgoingIsKnown: boolean =
          outgoing !== null && (outgoing === battingPitcher) !== (outgoing === fieldingPitcher);
        const changingTeamIsHome: boolean | null = weAreHome === null ? null : weAreHome !== (p.isOpponentChange === true);
        const isBattingTeams: boolean = outgoingIsKnown
          ? outgoing === battingPitcher
          : changingTeamIsHome !== null && changingTeamIsHome !== isTopOfInning;
        if (isTopOfInning !== isBattingTeams) homeStartingPitcher = newPitcherId;
        else awayStartingPitcher = newPitcherId;
        if (!isBattingTeams) {
          currentPitcherId = newPitcherId;
          // The new pitcher inherits the runners, not the count.
          atBatState.clear();
          pendingContact.clear();
        }
      }

      if (etype === EventType.GAME_START) {
        homeStartingPitcher = normalizePitcherId(payload?.homeLineupPitcherId as string | undefined);
        awayStartingPitcher = normalizePitcherId(payload?.awayLineupPitcherId as string | undefined);
        // Top of first: home team is in the field (away bats first).
        currentPitcherId = isTopOfInning ? homeStartingPitcher : awayStartingPitcher;
      }

      // ── Inning change → clear at-bat state and rotate to the new
      // ── defending team's starter (cached from GAME_START / PITCHING_CHANGE)
      if (etype === EventType.INNING_CHANGE) {
        atBatState.clear();
        pendingContact.clear();
        clearRunners();
        reachedHome.clear();
        outsThisInning = 0;
        // Flip the half-inning, then restore currentPitcherId from the cache
        // so out events at the top of the new half (before any PITCH_THROWN
        // re-seeds it) attribute to the right pitcher. If the cache is
        // empty for this side (lineup didn't include a starter), falls
        // back to null and the next real PITCH_THROWN will seed it.
        isTopOfInning = !isTopOfInning;
        currentPitcherId = isTopOfInning ? homeStartingPitcher : awayStartingPitcher;
      }

      // ── PITCH_THROWN ────────────────────────────────────────────────────
      if (etype === EventType.PITCH_THROWN) {
        const p = payload as PitchThrownPayload;
        const rawPitcherId = p.pitcherId ?? p.opponentPitcherId;
        const batterId = batterKey(p);
        const { outcome } = p;

        // Update currentPitcherId only when the payload carries a real id —
        // 'unknown-pitcher' must not overwrite the cached real starter that
        // INNING_CHANGE just restored (otherwise the stub pollutes state and
        // every subsequent out attributes to the phantom).
        if (rawPitcherId && rawPitcherId !== 'unknown-pitcher') {
          currentPitcherId = rawPitcherId;
        }
        // Use the resolved pitcher (real payload first, then current state)
        // so legacy 'unknown-pitcher' events still drive stats for whoever
        // the lineup said is on the mound.
        const pitcherId = resolvePitcher(rawPitcherId);

        // Skip if we lack enough context to track stats
        if (!pitcherId || !outcome) continue;

        if (!appearedThisGame.has(pitcherId)) {
          appearedThisGame.add(pitcherId);
          getStats(pitcherId).gamesAppeared += 1;
        }

        const s = getStats(pitcherId);
        const ab = getAtBat(batterId);
        hitBatterCountedByPitch = false;

        s.totalPitches += 1;

        const isStrike =
          isStrikeOutcome(outcome) ||
          outcome === PitchOutcome.FOUL ||
          outcome === PitchOutcome.IN_PLAY;

        if (isStrike) {
          s.strikes += 1;
        } else if (isBallOutcome(outcome)) {
          s.balls += 1;
        }

        // First pitch of this at-bat
        if (ab.isFirstPitch) {
          s.totalPAs += 1;
          if (isStrike) s.firstPitchStrikes += 1;
          ab.isFirstPitch = false;
        }

        if (p.isWildPitch) s.wildPitches += 1;

        ab.pitchNumber += 1;

        const countKey = `${ab.balls}-${ab.strikes}`;

        // ── Advance the count ───────────────────────────────────────────
        if (outcome === PitchOutcome.CALLED_STRIKE || outcome === PitchOutcome.SWINGING_STRIKE || outcome === PitchOutcome.FOUL_TIP) {
          ab.strikes += 1;
        } else if (outcome === PitchOutcome.FOUL) {
          if (ab.strikes < 2) ab.strikes += 1;
          // Foul with 2 strikes doesn't advance
        } else if (outcome === PitchOutcome.BALL || outcome === PitchOutcome.INTENTIONAL_BALL) {
          ab.balls += 1;
          if (ab.balls === 3) {
            ab.reachedThreeBalls = true;
            // 3-0 count: first 3 pitches were all balls (no strikes thrown)
            if (ab.pitchNumber === 3 && ab.strikes === 0) ab.reachedThreeZero = true;
          }
          if (ab.balls >= 4) {
            // Walk — terminal
            s.walksAllowed += 1;
            walkCountedByPitch = true;
            if (ab.reachedThreeBalls) s.threeBallCountPAs += 1;
            if (ab.reachedThreeZero) s.threeZeroCountPAs += 1;
            resetAtBat(batterId);
          }
        } else if (outcome === PitchOutcome.HIT_BY_PITCH) {
          s.hitBatters += 1;
          hitBatterCountedByPitch = true;
          if (ab.reachedThreeBalls) s.threeBallCountPAs += 1;
          if (ab.reachedThreeZero) s.threeZeroCountPAs += 1;
          resetAtBat(batterId);
        } else if (outcome === PitchOutcome.IN_PLAY) {
          // Ball in play — record pending contact for correlation with HIT/OUT
          pendingContact.set(batterId, { pitcherId, count: countKey });
          if (ab.reachedThreeBalls) s.threeBallCountPAs += 1;
          if (ab.reachedThreeZero) s.threeZeroCountPAs += 1;
          // Don't reset yet — wait for HIT/OUT event
        }

        // Check for strikeout via pitch count (3rd strike).
        // When detected here, we record strikeouts + baByCount and set a flag
        // so the subsequent explicit STRIKEOUT event only adds inningsPitchedOuts.
        if (ab.strikes >= 3) {
          s.strikeouts += 1;
          strikeoutHandledByPitch = true;
          // BA by count: strikeout is an out at the count before the final strike
          const prev = `${ab.balls}-${Math.min(ab.strikes - 1, 2)}`;
          const countStat = s.baByCount[prev] ?? s.baByCount['0-0'];
          if (countStat) {
            countStat.atBats += 1;
            countStat.average = countStat.atBats > 0 ? countStat.hits / countStat.atBats : NaN;
          }
          if (ab.reachedThreeBalls) s.threeBallCountPAs += 1;
          if (ab.reachedThreeZero) s.threeZeroCountPAs += 1;
          resetAtBat(batterId);
        }
      }

      // ── HIT ─────────────────────────────────────────────────────────────
      if (etype === EventType.HIT) {
        const p = payload as HitPayload;
        const pitcherId = resolvePitcher(p.pitcherId ?? p.opponentPitcherId);
        const batterId = batterKey(p);
        const fieldersChoice = p.fieldersChoice === true;
        if (pitcherId) {
          if (!appearedThisGame.has(pitcherId)) {
            appearedThisGame.add(pitcherId);
            getStats(pitcherId).gamesAppeared += 1;
          }
          const s = getStats(pitcherId);
          if (!fieldersChoice) s.hitsAllowed += 1;
          const contact = pendingContact.get(batterId);
          if (contact && contact.pitcherId === pitcherId) {
            const cs = s.baByCount[contact.count];
            if (cs) {
              cs.atBats += 1;
              if (!fieldersChoice) {
                cs.hits += 1;
              }
              cs.average = cs.hits / cs.atBats;
            }
            pendingContact.delete(batterId);
          }
          resetAtBat(batterId);
        }
        // ── Attribute runs from hit to current pitcher ──
        // No runs are charged when the inning is already over (e.g. a
        // fielder's choice whose preceding BASERUNNER_OUT was the 3rd
        // out). Matches deriveGameState's HIT guard.
        if (outsThisInning < OUTS_PER_INNING) {
          const bases = p.hitType === 'home_run' ? 4
            : p.hitType === 'triple' ? 3
            : p.hitType === 'double' ? 2
            : 1;
          movePlayRunners(
            { kind: 'hit', bases: bases as 1 | 2 | 3 | 4 },
            batterAsRunner(event, false),
            (event as { id?: string }).id,
          );
        }
      }

      // ── OUT (groundout, flyout, etc.) ────────────────────────────────────
      if (etype === EventType.OUT) {
        const p = payload as OutPayload;
        const pitcherId = resolvePitcher(p.pitcherId ?? p.opponentPitcherId);
        const batterId = batterKey(p);
        if (pitcherId) {
          if (!appearedThisGame.has(pitcherId)) {
            appearedThisGame.add(pitcherId);
            getStats(pitcherId).gamesAppeared += 1;
          }
          const s = getStats(pitcherId);
          s.inningsPitchedOuts += 1;
          const contact = pendingContact.get(batterId);
          if (contact && contact.pitcherId === pitcherId) {
            const cs = s.baByCount[contact.count];
            if (cs) {
              cs.atBats += 1;
              cs.average = cs.atBats > 0 ? cs.hits / cs.atBats : NaN;
            }
            pendingContact.delete(batterId);
          }
          resetAtBat(batterId);
        }
        outsThisInning += 1;
      }

      // ── STRIKEOUT (explicit event) ──────────────────────────────────────
      // Pitch progression (ab.strikes >= 3) handles strikeouts, baByCount,
      // and threeBallCount stats. This handler only adds the out recording.
      // If pitch progression already ran, skip redundant stat updates.
      if (etype === EventType.STRIKEOUT) {
        const pitcherId = resolvePitcher(payload?.pitcherId ?? payload?.opponentPitcherId);
        const batterId = batterKey(payload);
        if (pitcherId) {
          if (!appearedThisGame.has(pitcherId)) {
            appearedThisGame.add(pitcherId);
            getStats(pitcherId).gamesAppeared += 1;
          }
          const s = getStats(pitcherId);
          if (strikeoutHandledByPitch) {
            // Pitch progression already counted the strikeout; just record the out
            s.inningsPitchedOuts += 1;
          } else {
            // No prior pitch data — count both the strikeout and the out
            s.strikeouts += 1;
            s.inningsPitchedOuts += 1;
          }
          resetAtBat(batterId);
        }
        outsThisInning += 1;
        strikeoutHandledByPitch = false;
      }

      // ── DROPPED_THIRD_STRIKE ──────────────────────────────────────────────
      if (etype === EventType.DROPPED_THIRD_STRIKE) {
        const pitcherId = resolvePitcher(payload?.pitcherId ?? payload?.opponentPitcherId);
        const batterId = batterKey(payload);
        if (pitcherId) {
          if (!appearedThisGame.has(pitcherId)) {
            appearedThisGame.add(pitcherId);
            getStats(pitcherId).gamesAppeared += 1;
          }
          const s = getStats(pitcherId);
          // K already counted via pitch progression (ab.strikes >= 3) — do NOT double-count
          if (strikeoutHandledByPitch) {
            if (payload?.outcome === 'thrown_out') {
              s.inningsPitchedOuts += 1;
            }
          } else {
            s.strikeouts += 1;
            if (payload?.outcome === 'thrown_out') {
              s.inningsPitchedOuts += 1;
            }
          }
          if (payload?.isWildPitch) {
            s.wildPitches += 1;
          }
          resetAtBat(batterId);
        }
        if (payload?.outcome === 'thrown_out') {
          outsThisInning += 1;
        }
        strikeoutHandledByPitch = false;
        if (payload?.outcome !== 'thrown_out') {
          // Per OBR 9.16(a): runs scored by a runner who reached on an error
          // are unearned. A D3K reached_on_error puts the batter on first via
          // a charged error; track that so any subsequent run is unearned.
          // reached_wild_pitch (WP or PB) is not a charged error here — the
          // batter reached on a pitching/catching lapse, not a fielding error.
          const reachedOnError = payload?.outcome === 'reached_on_error';
          forceAdvanceRunners(batterAsRunner(event, reachedOnError));
        }
      }

      // ── WALK (explicit event) ────────────────────────────────────────────
      // Quick-walk (no preceding PITCH_THROWN events) won't have set
      // walkCountedByPitch, so we must count walksAllowed here and ensure
      // gamesAppeared / totalPAs are tracked for rate denominators.
      if (etype === EventType.WALK) {
        const rawPitcherId: string | undefined = payload?.pitcherId ?? payload?.opponentPitcherId;
        const pitcherId = resolvePitcher(rawPitcherId);
        const batterId = batterKey(payload);
        if (pitcherId) {
          // Update currentPitcherId from any real payload pitcher (no
          // !currentPitcherId guard) so subsequent forceAdvanceRunners /
          // scoreRun calls charge runs to whoever the walk says is on the
          // mound. Mirrors the PITCH_THROWN behavior; the stub check keeps
          // 'unknown-pitcher' from poisoning state.
          const realPayloadPitcher = normalizePitcherId(rawPitcherId);
          if (realPayloadPitcher) currentPitcherId = realPayloadPitcher;
          if (!walkCountedByPitch) {
            // Quick-walk: no PITCH_THROWN preceded this, so gamesAppeared
            // and totalPAs were never incremented for this PA.
            if (!appearedThisGame.has(pitcherId)) {
              appearedThisGame.add(pitcherId);
              getStats(pitcherId).gamesAppeared += 1;
            }
            getStats(pitcherId).totalPAs += 1;
            getStats(pitcherId).walksAllowed += 1;
          }
        }
        resetAtBat(batterId);
        walkCountedByPitch = false;
        forceAdvanceRunners(batterAsRunner(event, false));
      }

      // ── CATCHER_INTERFERENCE ─────────────────────────────────────────────
      // Batter reaches first without charging the pitcher; only the runner
      // state is affected. Per OBR 9.16, catcher interference is a
      // defensive miscue — any run scored by a runner who reached on CI
      // is unearned. Mark reachedOnError=true to match FIELD_ERROR
      // treatment so subsequent scores are classified correctly.
      if (etype === EventType.CATCHER_INTERFERENCE) {
        resetAtBat(batterKey(payload));
        forceAdvanceRunners(batterAsRunner(event, true));
      }

      // ── HIT_BY_PITCH (explicit event) ────────────────────────────────────
      if (etype === EventType.HIT_BY_PITCH) {
        const rawPitcherId: string | undefined = payload?.pitcherId ?? payload?.opponentPitcherId;
        const pitcherId = resolvePitcher(rawPitcherId);
        const batterId = batterKey(payload);
        if (pitcherId) {
          // Update currentPitcherId from any real payload pitcher (mirrors
          // PITCH_THROWN/WALK so subsequent run attribution stays correct).
          const realPayloadPitcher = normalizePitcherId(rawPitcherId);
          if (realPayloadPitcher) currentPitcherId = realPayloadPitcher;
          if (!hitBatterCountedByPitch) {
            // Recorded without its pitch, as Game History does.
            const s = getStats(pitcherId);
            if (!appearedThisGame.has(pitcherId)) {
              appearedThisGame.add(pitcherId);
              s.gamesAppeared += 1;
            }
            if (getAtBat(batterId).isFirstPitch) s.totalPAs += 1;
            s.hitBatters += 1;
          }
        }
        hitBatterCountedByPitch = false;
        resetAtBat(batterId);
        forceAdvanceRunners(batterAsRunner(event, false));
      }

      // ── DOUBLE_PLAY / SACRIFICE → still counts as outs ──────────────────
      if (etype === EventType.DOUBLE_PLAY || etype === EventType.SACRIFICE_BUNT || etype === EventType.SACRIFICE_FLY) {
        const pitcherId = resolvePitcher(payload?.pitcherId ?? payload?.opponentPitcherId);
        const batterId = batterKey(payload);
        // DP retires 2 outs (batter + forced runner); SB/SF retire 1.
        const defaultOuts = etype === EventType.DOUBLE_PLAY ? 2 : 1;
        const outsRecorded: number = payload?.outsRecorded ?? defaultOuts;
        if (pitcherId) {
          if (!appearedThisGame.has(pitcherId)) {
            appearedThisGame.add(pitcherId);
            getStats(pitcherId).gamesAppeared += 1;
          }
          const s = getStats(pitcherId);
          s.inningsPitchedOuts += outsRecorded;
          outsThisInning += outsRecorded;
          // Double plays ARE at-bats; sacrifices are NOT
          if (etype === EventType.DOUBLE_PLAY) {
            const contact = pendingContact.get(batterId);
            if (contact && contact.pitcherId === pitcherId) {
              const cs = s.baByCount[contact.count];
              if (cs) { cs.atBats += 1; cs.average = cs.atBats > 0 ? cs.hits / cs.atBats : NaN; }
            }
          }
          pendingContact.delete(batterId);
          resetAtBat(batterId);
        }
        // Sacrifices (OBR 9.08): sac bunt moves everyone up one (a squeeze
        // scores); sac fly scores the runner from 3rd. Runners with a linked
        // outcome are left to it.
        // The out is already counted above: a sacrifice that ends the inning
        // moves no runner and charges no run.
        if (
          (etype === EventType.SACRIFICE_BUNT || etype === EventType.SACRIFICE_FLY) &&
          outsThisInning < OUTS_PER_INNING
        ) {
          movePlayRunners(
            { kind: etype === EventType.SACRIFICE_BUNT ? 'sac_bunt' : 'sac_fly' },
            null,
            (event as { id?: string }).id,
          );
        }
        // Double play: remove the out runner and move up the forced ones
        // (play-runners) so earned-run classification stays accurate for
        // the remaining runners.
        if (etype === EventType.DOUBLE_PLAY) {
          // A run scored on the play is charged with the runner's own state,
          // so one who reached on an error stays unearned.
          const dp = applyDoublePlayToRunners(currentBases(), payload ?? {});
          for (const runner of dp.scoring) scoreRun(runner);
          setBases(dp.runners);
        }
      }

      // ── FIELD_ERROR → batter reaches on error (unearned), force advance ─
      if (etype === EventType.FIELD_ERROR) {
        const pitcherId = resolvePitcher(payload?.pitcherId ?? payload?.opponentPitcherId);
        const batterId = batterKey(payload);
        // Field errors ARE at-bats (no hit) — record to BA by count
        if (pitcherId) {
          const contact = pendingContact.get(batterId);
          if (contact && contact.pitcherId === pitcherId) {
            const cs = getStats(pitcherId).baByCount[contact.count];
            if (cs) { cs.atBats += 1; cs.average = cs.atBats > 0 ? cs.hits / cs.atBats : NaN; }
          }
          pendingContact.delete(batterId);
          resetAtBat(batterId);
        }
        forceAdvanceRunners(batterAsRunner(event, true));
      }

      // ── SCORE (explicit — stolen home, balk, runner advance) ───────────
      // No run is charged after the 3rd out (deriveGameState rules the same)
      // — e.g. a linked advance home recorded after a runner was thrown out
      // for the 3rd out on a sacrifice.
      // A run whose runner an advance took home is charged with his own state,
      // so one who reached on an error stays unearned (OBR 9.16).
      if (etype === EventType.SCORE) {
        const scorerId: string | undefined = payload?.scoringPlayerId;
        const runner = scorerId ? reachedHome.get(scorerId) : undefined;
        if (scorerId) reachedHome.delete(scorerId);
        if (outsThisInning < OUTS_PER_INNING) {
          if (runner) scoreRun(runner);
          else addRunToPitcher(1);
        }
      }

      // ── STOLEN_BASE / BASERUNNER_ADVANCE → update runner state ─────────
      if (etype === 'stolen_base' || etype === 'baserunner_advance') {
        const toBase: number | undefined = payload?.toBase;
        const fromBase: number | undefined = payload?.fromBase;
        const runnerId: string | undefined = payload?.runnerId;
        // The runner keeps his reached-on-error flag: from his base, or — for
        // a linked outcome on a hit — from the runner the hit left off.
        const prev: RunnerState =
          (payload?.relatedEventId ? detachedByPlay.get(`${payload.relatedEventId}:${fromBase}`) : undefined) ??
          (fromBase === 1 ? r1 : fromBase === 2 ? r2 : fromBase === 3 ? r3 : null);
        const state: Runner = { id: runnerId ?? prev?.id ?? 'unknown', reachedOnError: prev?.reachedOnError ?? false };
        if (runnerId) {
          // The run is charged by the SCORE event; just track base state, and
          // keep a runner going home for it.
          if (toBase === 4) reachedHome.set(runnerId, state);
          setBases(applyLinkedAdvance(currentBases(), payload, state, runnerIdOf));
        } else {
          // Legacy event with no runner id: clear the named base, place a
          // stand-in, and keep a runner going home (found on his base) for
          // the SCORE that names him.
          if (toBase === 4 && prev) reachedHome.set(prev.id, prev);
          if (fromBase === 1) r1 = null;
          else if (fromBase === 2) r2 = null;
          else if (fromBase === 3) r3 = null;
          if (toBase === 3) r3 = state;
          else if (toBase === 2) r2 = state;
          else if (toBase === 1) r1 = state;
        }
      }

      // ── AUTOMATIC_OUT → an empty lineup spot's out, on the pitcher's IP ─
      // No batter and no pitch: only the out is credited.
      if (etype === EventType.AUTOMATIC_OUT) {
        creditOuts(resolvePitcher(payload?.pitcherId ?? payload?.opponentPitcherId), 1);
      }

      // ── TRIPLE_PLAY → three outs and an at-bat; the half-inning is over ─
      if (etype === EventType.TRIPLE_PLAY) {
        const pitcherId = resolvePitcher(payload?.pitcherId ?? payload?.opponentPitcherId);
        const batterId = batterKey(payload);
        const contact = pendingContact.get(batterId);
        if (pitcherId && contact?.pitcherId === pitcherId) {
          const cs = getStats(pitcherId).baByCount[contact.count];
          if (cs) { cs.atBats += 1; cs.average = cs.hits / cs.atBats; }
        }
        pendingContact.delete(batterId);
        resetAtBat(batterId);
        creditOuts(pitcherId, 3);
      }

      // ── BALK → every runner up one; the SCORE after it charges the run ──
      if (etype === EventType.BALK) {
        if (r3) reachedHome.set(r3.id, r3);
        r3 = r2;
        r2 = r1;
        r1 = null;
      }

      // ── SUBSTITUTION → a pinch runner takes over the base and its history ─
      if (etype === EventType.SUBSTITUTION) {
        const { inPlayerId, outPlayerId } = (payload ?? {}) as { inPlayerId?: string; outPlayerId?: string };
        if (inPlayerId && outPlayerId) {
          const replace = (runner: RunnerState): RunnerState =>
            runner?.id === outPlayerId ? { ...runner, id: inPlayerId } : runner;
          r1 = replace(r1);
          r2 = replace(r2);
          r3 = replace(r3);
        }
      }

      // ── CAUGHT_STEALING → remove runner ────────────────────────────────
      if (etype === 'caught_stealing') {
        const fromBase: number | undefined = payload?.fromBase;
        if (fromBase === 1) r1 = null;
        else if (fromBase === 2) r2 = null;
        else if (fromBase === 3) r3 = null;
        creditOuts(resolvePitcher(payload?.pitcherId ?? payload?.opponentPitcherId), 1);
      }

      // ── BASERUNNER_OUT → runner called out (fielder's choice) ──────────
      if (etype === 'baserunner_out') {
        if (typeof payload?.runnerId === 'string') setBases(applyRunnerOut(currentBases(), payload, runnerIdOf));
        creditOuts(resolvePitcher(payload?.pitcherId ?? payload?.opponentPitcherId), 1);
      }

      // ── PICKOFF_ATTEMPT → remove runner if out ─────────────────────────
      if (etype === 'pickoff_attempt') {
        const outcome: string | undefined = payload?.outcome;
        if (outcome === 'out') {
          const base: number | undefined = payload?.base;
          if (base === 1) r1 = null;
          else if (base === 2) r2 = null;
          else if (base === 3) r3 = null;
          creditOuts(resolvePitcher(payload?.pitcherId ?? payload?.opponentPitcherId), 1);
        }
      }

      // ── RUNDOWN → remove/move runner based on outcome ──────────────────
      if (etype === 'rundown') {
        const startBase: number | undefined = payload?.startBase;
        const outcome: string | undefined = payload?.outcome;
        const runnerId: string | undefined = payload?.runnerId;
        // Capture runner's error flag before clearing
        const prev: RunnerState = startBase === 1 ? r1 : startBase === 2 ? r2 : startBase === 3 ? r3 : null;
        if (startBase === 1) r1 = null;
        else if (startBase === 2) r2 = null;
        else if (startBase === 3) r3 = null;
        if (outcome === 'safe') {
          const safeAtBase: number | undefined = payload?.safeAtBase;
          const state: RunnerState = { id: runnerId ?? prev?.id ?? 'unknown', reachedOnError: prev?.reachedOnError ?? false };
          if (safeAtBase === 1) r1 = state;
          else if (safeAtBase === 2) r2 = state;
          else if (safeAtBase === 3) r3 = state;
        } else if (outcome === 'out') {
          creditOuts(resolvePitcher(payload?.pitcherId ?? payload?.opponentPitcherId), 1);
        }
      }
    }
  }

  for (const pitcherId of importedPitcherIds) delete statsMap.get(pitcherId)?.battersFaced;

  // ── Compute derived rates for all pitchers ─────────────────────────────
  for (const s of statsMap.values()) finalizePitchingRates(s, inningsPerGame);

  return statsMap;
}
