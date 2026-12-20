import { EventType, type GameEvent, type PitchThrownPayload, type HitPayload, type SubstitutionPayload, type PitchingChangePayload, type BaserunnerMovePayload, type PickoffPayload, type RundownPayload, type DroppedThirdStrikePayload } from '../types/game-event';
import type { LiveGameState } from '../types/game';
import { STRIKES_FOR_STRIKEOUT, OUTS_PER_INNING } from '../constants/baseball';
import {
  applyLinkedAdvance,
  applyDoublePlayToRunners,
  type DoublePlayMove,
  applyPlayToRunners,
  applyRunnerOut,
  collectLinkedRunnerOutcomes,
  type LinkedRunnerOutcomes,
} from '../rules/play-runners';
import { importScores, type ImportedGameSummaryPayload } from '../integrations/gamechanger/import-events';

/**
 * Replay-order filter for correction events, in the camelCase GameEvent
 * domain (counterpart of applyPitchReverted in event-filters.ts, which
 * operates on snake_case DB rows). PITCH_REVERTED trims the accumulated
 * stream back to a sequence number; EVENT_VOIDED removes its target event
 * (matched by id, falling back to voidedSequenceNumber). The correction
 * markers themselves never reach the replay loop.
 */
export function filterVoidedAndRevertedEvents(events: GameEvent[]): GameEvent[] {
  const result: GameEvent[] = [];
  for (const event of events) {
    if (event.eventType === EventType.PITCH_REVERTED) {
      const p = event.payload as { revertToSequenceNumber?: number };
      if (typeof p.revertToSequenceNumber === 'number') {
        const keepUntilSeq = p.revertToSequenceNumber;
        // Filter the accumulated result (not the original array) so that
        // earlier corrections are respected — mirrors applyPitchReverted.
        result.splice(0, result.length, ...result.filter((r) => r.sequenceNumber <= keepUntilSeq));
      }
    } else if (event.eventType === EventType.EVENT_VOIDED) {
      const p = event.payload as { voidedEventId?: string; voidedSequenceNumber?: number };
      let idx = p.voidedEventId ? result.findIndex((r) => r.id === p.voidedEventId) : -1;
      if (idx === -1 && typeof p.voidedSequenceNumber === 'number') {
        idx = result.findIndex((r) => r.sequenceNumber === p.voidedSequenceNumber);
      }
      if (idx !== -1) result.splice(idx, 1);
    } else {
      result.push(event);
    }
  }
  return result;
}

/**
 * Derives the current live game state by replaying a sorted array of GameEvents.
 * This is a pure function — same inputs always produce the same output.
 * Events must be sorted by sequenceNumber ascending before calling.
 * EVENT_VOIDED / PITCH_REVERTED corrections are applied internally, so
 * callers may pass the raw event stream (pre-filtered input is also fine —
 * the filter is idempotent).
 */
export function deriveGameState(
  gameId: string,
  events: GameEvent[],
  // Home/away is derived from isTopOfInning, not the team id — kept for a
  // stable call signature across web/mobile callers.
  _homeTeamId: string,
): LiveGameState {
  const activeEvents = filterVoidedAndRevertedEvents(events);
  // Linked runner outcomes (BASERUNNER_OUT / BASERUNNER_ADVANCE with
  // relatedEventId) grouped by their parent play — see rules/play-runners.
  const runnerOverridesByParentId = collectLinkedRunnerOutcomes(activeEvents);
  const state: LiveGameState = {
    gameId,
    inning: 1,
    isTopOfInning: true,
    outs: 0,
    balls: 0,
    strikes: 0,
    homeScore: 0,
    awayScore: 0,
    runnersOnBase: { first: null, second: null, third: null },
    currentBatterId: null,
    currentPitcherId: null,
    currentPitcherPitchCount: 0,
    completedTopHalfPAs: 0,
    completedBottomHalfPAs: 0,
    lastCompletedTopHalfBatterId: null,
    lastCompletedBottomHalfBatterId: null,
    homeLeadoffBatterId: null,
    awayLeadoffBatterId: null,
    isFinal: false,
    pitcherPitchCounts: {},
    pitcherStrikeCounts: {},
  };

  // Aliases — mutated by PITCH_THROWN below; exposed on the returned state so
  // consumers (pitch-count compliance UI) can read every pitcher's totals.
  const pitcherCounts = state.pitcherPitchCounts;
  const strikeCounts = state.pitcherStrikeCounts;

  for (const event of activeEvents) {
    switch (event.eventType) {
      case EventType.GAME_START: {
        const p = event.payload as {
          homeLineupPitcherId?: string;
          awayLineupPitcherId?: string;
          homeLeadoffBatterId?: string;
          awayLeadoffBatterId?: string;
        };
        state.currentPitcherId = state.isTopOfInning
          ? p.homeLineupPitcherId ?? null
          : p.awayLineupPitcherId ?? null;
        // Cache both leadoffs so INNING_CHANGE can restore the right one when
        // a half-inning starts with no current batter (e.g. home-team scorer
        // entered only the home leadoff via the LineupSetupModal).
        state.homeLeadoffBatterId = p.homeLeadoffBatterId ?? null;
        state.awayLeadoffBatterId = p.awayLeadoffBatterId ?? null;
        // Top of first: away team bats, so the away leadoff is current.
        // Bottom of first (or when replay starts mid-inning): home leadoff.
        state.currentBatterId = state.isTopOfInning
          ? state.awayLeadoffBatterId
          : state.homeLeadoffBatterId;
        break;
      }

      case EventType.PITCH_THROWN: {
        const p = event.payload as PitchThrownPayload;
        const pitcherId = p.pitcherId ?? p.opponentPitcherId ?? null;
        const batterId  = p.batterId  ?? p.opponentBatterId  ?? null;
        state.currentPitcherId = pitcherId;
        state.currentBatterId  = batterId;
        if (pitcherId) {
          pitcherCounts[pitcherId] = (pitcherCounts[pitcherId] ?? 0) + 1;
          state.currentPitcherPitchCount = pitcherCounts[pitcherId];
          // A strike is any pitch that isn't a ball or a hit batsman —
          // fouls and balls put in play included. Counted here, alongside
          // the pitch itself, so the two totals can never drift apart.
          if (
            p.outcome !== 'ball' &&
            p.outcome !== 'intentional_ball' &&
            p.outcome !== 'hit_by_pitch'
          ) {
            strikeCounts[pitcherId] = (strikeCounts[pitcherId] ?? 0) + 1;
          }
        }

        switch (p.outcome) {
          case 'called_strike':
          case 'swinging_strike':
          case 'foul_tip':
            if (state.strikes < STRIKES_FOR_STRIKEOUT - 1) state.strikes++;
            break;
          case 'foul':
            if (state.strikes < STRIKES_FOR_STRIKEOUT - 1) state.strikes++;
            break;
          case 'ball':
          case 'intentional_ball':
            state.balls++;
            break;
          case 'hit_by_pitch':
            // Batter advances to first; handled by HIT_BY_PITCH event
            state.balls = 0;
            state.strikes = 0;
            break;
          case 'in_play':
            // Outcome determined by subsequent HIT / OUT / etc. event
            break;
        }
        break;
      }

      case EventType.WALK:
      case EventType.HIT_BY_PITCH:
      case EventType.CATCHER_INTERFERENCE: {
        // Per OBR 9.04(a)(2), bases-loaded walk / HBP / catcher interference
        // force in a run. Same state transition in all three cases: batter
        // reaches first, runners advance when forced.
        // Prefer the payload's batter/opponentBatter id over currentBatterId:
        // currentBatterId is only updated by PITCH_THROWN, so between PAs it
        // may still point at the previous batter if the scorer jumps
        // straight to a walk/HBP/CI (or if events arrive out of order
        // via corrections).
        const p = event.payload as { batterId?: string; opponentBatterId?: string };
        const batterId = baserunnerIdentity(p, state.currentBatterId, event.id);
        const walkBasesLoaded = !!(
          state.runnersOnBase.first &&
          state.runnersOnBase.second &&
          state.runnersOnBase.third
        );
        state.runnersOnBase = forceAdvanceRunners(state.runnersOnBase, batterId);
        if (walkBasesLoaded) addRuns(state, 1, state.isTopOfInning);
        state.balls = 0;
        state.strikes = 0;
        incrementPA(state, event);
        break;
      }

      case EventType.HIT: {
        const p = event.payload as HitPayload;
        const bases = hitTypeToBases(p.hitType);
        // Place the payload's batter on base, not state.currentBatterId:
        // currentBatterId only updates on PITCH_THROWN, so a HIT recorded
        // without a preceding pitch (quick entry) would otherwise strand the
        // stale previous batter's id on the bag. Mirrors the WALK handler.
        const hitBatterId = baserunnerIdentity(p, state.currentBatterId, event.id);
        // Guard runner advancement / run scoring when the inning is already
        // over (e.g. a fielder's choice whose preceding BASERUNNER_OUT was
        // the 3rd out). The batter still completes a PA + AB, so incrementPA
        // runs unconditionally — mirrors the SACRIFICE_FLY shape above.
        if (state.outs < OUTS_PER_INNING) {
          // Runners with a linked BASERUNNER_OUT / BASERUNNER_ADVANCE event
          // (same parent id) are excluded from default scoring + advancement;
          // the linked event handles them. Lets the scorer record "R2 held at
          // 3B on a double" or "R1 thrown out at 3B advancing" without
          // double-counting runs or stranding the runner on a default base.
          const played = applyPlayToRunners(
            state.runnersOnBase,
            { kind: 'hit', bases: bases as 1 | 2 | 3 | 4 },
            hitBatterId,
            runnerOverridesByParentId.get(event.id),
            (runnerId) => runnerId,
          );
          if (played.runs > 0) addRuns(state, played.runs, state.isTopOfInning);
          state.runnersOnBase = played.runners;
        }
        state.balls = 0;
        state.strikes = 0;
        incrementPA(state, event);
        break;
      }

      case EventType.SCORE: {
        // Each SCORE event represents exactly 1 run scored (rbis tracks RBI credit,
        // which may be 0 for balks/wild pitches, but the run still counts).
        // No run can score after the 3rd out of a half-inning.
        if (state.outs < OUTS_PER_INNING) {
          addRuns(state, 1, state.isTopOfInning);
        }
        break;
      }

      case EventType.FIELD_ERROR: {
        // Batter reaches base on the error — force-advance any runners already
        // on base (same logic as a walk) and place batter on first.
        // If bases were loaded, the runner on third is forced home.
        const p = event.payload as { batterId?: string; opponentBatterId?: string };
        const errorBatterId = baserunnerIdentity(p, state.currentBatterId, event.id);
        const errorBasesLoaded = !!(
          state.runnersOnBase.first &&
          state.runnersOnBase.second &&
          state.runnersOnBase.third
        );
        state.runnersOnBase = forceAdvanceRunners(state.runnersOnBase, errorBatterId);
        if (errorBasesLoaded) addRuns(state, 1, state.isTopOfInning);
        state.balls = 0;
        state.strikes = 0;
        incrementPA(state, event);
        break;
      }

      case EventType.OUT:
      case EventType.STRIKEOUT: {
        state.outs++;
        state.balls = 0;
        state.strikes = 0;
        incrementPA(state, event);
        break;
      }

      case EventType.AUTOMATIC_OUT: {
        // An empty spot in the batting order: an out with no batter, so no
        // plate appearance is counted and no runner moves.
        state.outs = Math.min(state.outs + 1, OUTS_PER_INNING);
        state.balls = 0;
        state.strikes = 0;
        break;
      }

      case EventType.DROPPED_THIRD_STRIKE: {
        const p = event.payload as DroppedThirdStrikePayload;
        if (p.outcome === 'thrown_out') {
          state.outs++;
        } else {
          // Batter reaches first — force-advance runners
          const d3kBatterId = baserunnerIdentity(p, state.currentBatterId, event.id);
          const basesLoaded = !!(
            state.runnersOnBase.first &&
            state.runnersOnBase.second &&
            state.runnersOnBase.third
          );
          state.runnersOnBase = forceAdvanceRunners(state.runnersOnBase, d3kBatterId);
          if (basesLoaded) addRuns(state, 1, state.isTopOfInning);
        }
        state.balls = 0;
        state.strikes = 0;
        incrementPA(state, event);
        break;
      }

      case EventType.SACRIFICE_BUNT: {
        // Per OBR 9.08(a): a sac bunt's purpose is to advance one or more
        // runners at the cost of the batter's out. The common pattern is
        // every runner advances one base (squeeze play scores the runner
        // from third). Uncommon double-advances require manual
        // BASERUNNER_ADVANCE events.
        state.outs++;
        applySacrificeRunners(state, { kind: 'sac_bunt' }, runnerOverridesByParentId.get(event.id));
        state.balls = 0;
        state.strikes = 0;
        incrementPA(state, event);
        break;
      }

      case EventType.SACRIFICE_FLY: {
        state.outs++;
        applySacrificeRunners(state, { kind: 'sac_fly' }, runnerOverridesByParentId.get(event.id));
        state.balls = 0;
        state.strikes = 0;
        incrementPA(state, event);
        break;
      }

      case EventType.DOUBLE_PLAY: {
        // Batter is the first out and the forced runner (usually from 1st
        // on a standard 6-4-3 GIDP) is the second. The runner named by
        // runnerOutBase leaves the bases, a runner on 3rd the scorer said
        // scored crosses (his run counts: the scorer confirmed it, a time
        // play included) and, on a ground-ball double play, the other forced
        // runners move up (see play-runners). Legacy events with no runner
        // attribution only bump the out counter.
        state.outs = Math.min(state.outs + 2, OUTS_PER_INNING);
        const dp = applyDoublePlayToRunners(state.runnersOnBase, event.payload as DoublePlayMove);
        if (dp.scoring.length > 0) addRuns(state, dp.scoring.length, state.isTopOfInning);
        state.runnersOnBase = dp.runners;
        state.balls = 0;
        state.strikes = 0;
        incrementPA(state, event);
        break;
      }

      case EventType.TRIPLE_PLAY: {
        state.outs = Math.min(state.outs + 3, OUTS_PER_INNING);
        state.balls = 0;
        state.strikes = 0;
        incrementPA(state, event);
        break;
      }

      case EventType.INNING_CHANGE: {
        state.outs = 0;
        state.balls = 0;
        state.strikes = 0;
        state.runnersOnBase = { first: null, second: null, third: null };
        // Clear stale pitcher — the next PITCH_THROWN or PITCHING_CHANGE
        // will set the correct pitcher for the new half-inning.
        state.currentPitcherId = null;
        state.currentPitcherPitchCount = 0;
        if (state.isTopOfInning) {
          state.isTopOfInning = false;
        } else {
          state.isTopOfInning = true;
          state.inning++;
        }
        // Reset the current batter to the new offensive team's cached
        // leadoff (may be null if that team's leadoff was never recorded —
        // e.g. mobile home-team scorer who didn't enter the opponent's
        // lineup). This both fixes the original bug (Huskies-at-home stats
        // blank because home leadoff never reaches currentBatterId) and
        // prevents the prior half-inning's last batter from leaking into
        // the next half-inning, which would mis-attribute opponent
        // at-bats to a real player on the other team. The scorer is
        // expected to advance the lineup mid-inning via the Pinch Hitter
        // flow until a real batting-order screen exists.
        state.currentBatterId = state.isTopOfInning
          ? state.awayLeadoffBatterId
          : state.homeLeadoffBatterId;
        break;
      }

      case EventType.PITCHING_CHANGE: {
        const p = event.payload as PitchingChangePayload;
        state.currentPitcherId = p.newPitcherId;
        state.currentPitcherPitchCount = pitcherCounts[p.newPitcherId] ?? 0;
        break;
      }

      case EventType.SUBSTITUTION: {
        const p = event.payload as SubstitutionPayload;
        // A LINEUP_CONTRACTION has no incoming player. It only changes the
        // ordered slot reducer, not the active batter or runner identities.
        if (!p.inPlayerId) break;
        if (p.outPlayerId !== undefined && state.currentBatterId === p.outPlayerId) {
          state.currentBatterId = p.inPlayerId;
        }
        // Update runners if substituted player is on base. outPlayerId is
        // optional (e.g. when replacing a not-yet-identified runner), in
        // which case fall back to runnerBase to locate the slot to replace.
        const { runnersOnBase } = state;
        if (p.outPlayerId !== undefined) {
          if (runnersOnBase.first === p.outPlayerId) runnersOnBase.first = p.inPlayerId;
          if (runnersOnBase.second === p.outPlayerId) runnersOnBase.second = p.inPlayerId;
          if (runnersOnBase.third === p.outPlayerId) runnersOnBase.third = p.inPlayerId;
        } else if (p.runnerBase) {
          if (p.runnerBase === 1) runnersOnBase.first = p.inPlayerId;
          else if (p.runnerBase === 2) runnersOnBase.second = p.inPlayerId;
          else if (p.runnerBase === 3) runnersOnBase.third = p.inPlayerId;
        }
        break;
      }

      case EventType.STOLEN_BASE:
      case EventType.BASERUNNER_ADVANCE: {
        const p = event.payload as unknown as BaserunnerMovePayload;
        // A linked outcome after a HIT names the runner's pre-play base; the
        // HIT already dropped him, so only the placement applies (toBase 4
        // places nothing — the SCORE event adds the run). See play-runners.
        // An older move with no runner id still moves someone: the event id
        // stands in for him, as baserunnerIdentity does for batters.
        state.runnersOnBase = applyLinkedAdvance(
          state.runnersOnBase,
          p,
          p.runnerId ?? event.id,
          (runnerId) => runnerId,
        );
        break;
      }

      case EventType.BASERUNNER_OUT: {
        // A specific runner is called out (e.g., on a fielder's choice).
        // The batter's PA is handled by a subsequent HIT event, so do NOT
        // reset balls/strikes or increment PA here.
        // Two runners can share an id, so the named base wins; a linked out
        // whose runner the play already dropped clears nothing (play-runners).
        const runners = applyRunnerOut(
          state.runnersOnBase,
          event.payload as unknown as BaserunnerMovePayload,
          (runnerId) => runnerId,
        );
        state.runnersOnBase = runners;
        state.outs++;
        break;
      }

      case EventType.CAUGHT_STEALING: {
        const p = event.payload as unknown as BaserunnerMovePayload;
        const runners = { ...state.runnersOnBase };
        if (p.fromBase === 1) runners.first  = null;
        else if (p.fromBase === 2) runners.second = null;
        else if (p.fromBase === 3) runners.third  = null;
        state.runnersOnBase = runners;
        state.outs++;
        state.balls = 0;
        state.strikes = 0;
        break;
      }

      case EventType.PICKOFF_ATTEMPT: {
        const p = event.payload as unknown as PickoffPayload;
        if (p.outcome === 'out') {
          const runners = { ...state.runnersOnBase };
          if (p.base === 1) runners.first  = null;
          else if (p.base === 2) runners.second = null;
          else if (p.base === 3) runners.third  = null;
          state.runnersOnBase = runners;
          state.outs++;
        }
        // outcome === 'safe' — no state change
        break;
      }

      case EventType.RUNDOWN: {
        const p = event.payload as unknown as RundownPayload;
        const runners = { ...state.runnersOnBase };
        // Remove runner from starting base
        if (p.startBase === 1) runners.first  = null;
        else if (p.startBase === 2) runners.second = null;
        else if (p.startBase === 3) runners.third  = null;

        if (p.outcome === 'out') {
          state.outs++;
        } else if (p.outcome === 'safe') {
          // safeAtBase is required by the discriminated union when outcome === 'safe'
          if (p.safeAtBase === 1) runners.first  = p.runnerId;
          else if (p.safeAtBase === 2) runners.second = p.runnerId;
          else if (p.safeAtBase === 3) runners.third  = p.runnerId;
        }
        state.runnersOnBase = runners;
        break;
      }

      case EventType.BALK: {
        // All runners advance one base; runner on 3rd scores via subsequent SCORE event
        const runners = { ...state.runnersOnBase };
        runners.third  = runners.second;
        runners.second = runners.first;
        runners.first  = null;
        state.runnersOnBase = runners;
        break;
      }

      case EventType.IMPORTED_GAME_SUMMARY: {
        // An imported game has no plays to replay: its summary is the score,
        // as computeLineScore reads it.
        const scores = importScores(event.payload as unknown as ImportedGameSummaryPayload);
        state.homeScore = scores.homeScore;
        state.awayScore = scores.awayScore;
        break;
      }

      case EventType.GAME_END: {
        // Marks the game final. Scores/runners are left untouched — the
        // event's payload scores are advisory (the server re-derives finals
        // from the full log when completing the game).
        state.isFinal = true;
        break;
      }
    }
  }

  return state;
}

/**
 * Who to put on the bases for this plate appearance.
 *
 * Opponent halves frequently have no batter id: a scorer keeping their own
 * team's book has no opponent roster, and entering the opponent lineup is
 * optional. Falling through to null meant the batter was never placed on a
 * base — the runner simply vanished, and every run they would later have
 * scored was lost, so a string of opponent hits left the score at 0.
 *
 * The event id is a stable stand-in: it replays identically, is unique per
 * plate appearance (so three anonymous runners can be on base at once), and
 * cannot collide with a real player id. It identifies a runner only — stats
 * attribution still reads the payload's batter fields, which stay empty, so
 * nothing is mis-credited to a named player.
 */
function baserunnerIdentity(
  payload: { batterId?: string; opponentBatterId?: string },
  currentBatterId: string | null,
  eventId: string,
): string {
  return payload.batterId ?? payload.opponentBatterId ?? currentBatterId ?? eventId;
}

function hitTypeToBases(hitType: string): number {
  switch (hitType) {
    case 'single': return 1;
    case 'double': return 2;
    case 'triple': return 3;
    case 'home_run': return 4;
    default: return 1;
  }
}

function forceAdvanceRunners(
  runners: LiveGameState['runnersOnBase'],
  batterId: string | null,
): LiveGameState['runnersOnBase'] {
  // Walk / HBP: only runners forced by the batter taking first base advance.
  // A runner is forced only if every base between them and home is occupied.
  const updated = { ...runners };
  if (updated.first && updated.second && updated.third) {
    // runner on 3rd scores (run counted by caller)
    updated.third = updated.second;
    updated.second = updated.first;
    updated.first = batterId;
  } else if (updated.first && updated.second) {
    updated.third = updated.second;
    updated.second = updated.first;
    updated.first = batterId;
  } else if (updated.first) {
    updated.second = updated.first;
    updated.first = batterId;
  } else {
    updated.first = batterId;
  }
  return updated;
}

/**
 * A sacrifice's runner movement (the batter's out already counted): the
 * shared default — sac bunt: everyone up one, squeeze scores; sac fly: the
 * runner from 3rd scores — for every runner without a linked outcome. Runs
 * count only while the inning is still alive.
 */
function applySacrificeRunners(
  state: LiveGameState,
  play: { kind: 'sac_bunt' } | { kind: 'sac_fly' },
  overrides: LinkedRunnerOutcomes | undefined,
): void {
  const played = applyPlayToRunners(state.runnersOnBase, play, null, overrides, (runnerId) => runnerId);
  if (state.outs >= OUTS_PER_INNING) return;
  addRuns(state, played.runs, state.isTopOfInning);
  state.runnersOnBase = played.runners;
}

/**
 * Counts a completed plate appearance for the half now batting and records
 * who completed it — the anchor deriveDueBatter rotates from.
 */
function incrementPA(state: LiveGameState, event: GameEvent): void {
  const p = event.payload as { batterId?: string; opponentBatterId?: string };
  const batterId = p.batterId ?? p.opponentBatterId ?? state.currentBatterId;
  if (state.isTopOfInning) {
    state.completedTopHalfPAs++;
    state.lastCompletedTopHalfBatterId = batterId;
  } else {
    state.completedBottomHalfPAs++;
    state.lastCompletedBottomHalfBatterId = batterId;
  }
}

function addRuns(state: LiveGameState, runs: number, isOffensiveTeamTop: boolean): void {
  if (isOffensiveTeamTop) {
    state.awayScore += runs;
  } else {
    state.homeScore += runs;
  }
}
