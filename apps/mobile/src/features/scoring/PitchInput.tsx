import { useRef, useState, type ReactNode } from 'react';
import { View, Text, TouchableOpacity, ScrollView } from 'react-native';
import { AppModal } from '../../navigation/AppModal';
import { HitType, PitchOutcome, PitchType, HitTrajectory, playRunnerOptions, evaluatePlayRunnerOutcomes, suggestFieldingSequences } from '@baseball/shared';
import type { DefensiveLineup, DroppedThirdStrikeOutcome, SacrificeEligibility, BattedBall, HardHitAnswer, RunnerOutcomePlay } from '@baseball/shared';
import { DefensiveDiamond } from './DefensiveDiamond';
import { FieldLocationModal, hasSeveralOuts, suggestionsForPlay, type FieldPlay, type FieldPlayResult } from './FieldLocationModal';
import { HardHitRow, type HardHitControl } from './HardHitRow';
import { PlaySequenceSheet } from './PlaySequenceSheet';
import type { PlayKind } from './PlayEntryPanel';
import { battedBallPayloadFields, type BattedBallPayloadFields } from './batted-ball-fields';

interface DroppedThirdStrikeDetails {
  outcome: DroppedThirdStrikeOutcome;
  fieldingSequence?: number[];
  errorBy?: number;
  isWildPitch?: boolean;
}

type Base = 1 | 2 | 3;

/** A batted out as entered: the ball (null with no location), the sequence and, for an Out, its kind. */
type EnteredPlay = { battedBall: BattedBall | null; sequence: number[]; outKind: PlayKind | null };

const PLAY_SHEET_TITLES: Record<FieldPlay, string> = {
  out: 'Out — who made the play?',
  sac_fly: 'Sac fly — who made the play?',
  sac_bunt: 'Sac bunt — who made the play?',
  double_play: 'Double play — who made the play?',
  triple_play: 'Triple play — who made the play?',
};

export type BattedOutType = 'groundout' | 'flyout' | 'lineout' | 'popout' | 'other';

/**
 * Maps the scorer's chosen batted-ball out type to the `HitTrajectory` the
 * shared sacrifice rule (`sacrificeEligibility` in `@baseball/shared`)
 * expects. 'other' has no trajectory equivalent and deliberately maps to
 * `undefined` (the rule treats an unknown trajectory as non-disqualifying).
 * Single source of truth — also used by `score.tsx`'s `handleOut` so the
 * OUT event payload's trajectory matches what gated this exact prompt.
 */
export function trajectoryForOutType(outType: BattedOutType): HitTrajectory | undefined {
  switch (outType) {
    case 'groundout':
      return HitTrajectory.GROUND_BALL;
    case 'flyout':
      return HitTrajectory.FLY_BALL;
    case 'lineout':
      return HitTrajectory.LINE_DRIVE;
    case 'popout':
      return HitTrajectory.FLY_BALL;
    default:
      return undefined;
  }
}

export type RosterPlayer = {
  id: string;
  name: string;
  jerseyNumber?: number;
  /** Optional split-name fields for richer display (e.g., on the defensive diamond). */
  firstName?: string;
  lastName?: string;
  /** Player's primary defensive position (e.g., 'SS', 'CF'). Seeds the defensive alignment. */
  primaryPosition?: string | null;
};

/**
 * Per-runner outcome on a play whose batter-result stands but whose
 * existing runners diverge from the default auto-advance. Used by the
 * post-hit modal for singles, doubles and triples with runners on base.
 * Which bases each kind may name comes from hitRunnerOptions in
 * @baseball/shared; whether a set of choices can all be true together, from
 * evaluateHitRunnerOutcomes.
 *
 * - `auto`     — runner advances by the default amount (no event emitted).
 * - `held`     — runner stops at `toBase`, short of the default. Recorded
 *                as a BASERUNNER_ADVANCE event linked via relatedEventId.
 * - `advanced` — runner takes more than the default, to `toBase` (4 = scored).
 *                Recorded as a linked BASERUNNER_ADVANCE, plus a SCORE when
 *                they reach home — the advance never credits the run itself.
 *                `afterThirdOut` (set by the scorer screen, never the
 *                prompt) marks a time-play run that crossed after the third
 *                out: the advance home is recorded with no SCORE.
 * - `thrown_out` — runner is thrown out advancing. Recorded as a
 *                BASERUNNER_OUT event linked via relatedEventId, carrying
 *                the putout order (e.g. [8, 6, 2]) when the scorer entered
 *                one; absent when skipped. On a sac bunt the scorer also
 *                says the base he was put out at (`atBase`, recorded as the
 *                out's `toBase`): only an out at his first base of
 *                advancement voids the sacrifice (OBR 9.08(a), (c)).
 */
export type RunnerOutcome = {
  runnerId: string;
  fromBase: Base;
} & (
  | { kind: 'auto' }
  | { kind: 'held'; toBase: 1 | 2 | 3 }
  | { kind: 'advanced'; toBase: 3 | 4; afterThirdOut?: boolean }
  | { kind: 'thrown_out'; fieldingSequence?: number[]; atBase?: 2 | 3 | 4 }
);

/** A double play's retired runner and what the scorer said about the play. */
export interface DoublePlayPick {
  runnerId: string;
  base: Base;
  /** Caught in the air: nobody was forced. */
  ballCaught: boolean;
  /** Set when a runner was left on 3rd: whether he scored. */
  runnerFromThirdScored?: boolean;
}

interface PitchInputProps {
  onRecordPitch: (
    outcome: PitchOutcome,
    pitchType?: PitchType,
    zoneLocation?: number,
  ) => void;
  /** Scorer opted into pitch-type tracking at game start. When false the
   *  picker is hidden entirely rather than shown-and-ignored. */
  trackPitchType?: boolean;
  /** Scorer opted into pitch-location tracking at game start. */
  trackPitchLocation?: boolean;
  /** Show the field pop-up after a batted-ball outcome is chosen (the game's GAME_START hitLocationEnabled). */
  trackHitLocation?: boolean;
  /**
   * Receives the batted-ball payload fields immediately before any in-play
   * terminal handler is invoked — {} when nothing was captured, so the
   * receiver never holds a previous play's location or hard-hit answer.
   */
  onBattedBall?: (fields: BattedBallPayloadFields) => void;
  /** `trajectory` is the scorer's answer to "How was it hit?", asked after the field pop-up. */
  onRecordHit: (hitType: HitType, trajectory: HitTrajectory) => void;
  /**
   * Optional: when present and the scorer taps 2B / 3B with runners on base,
   * the post-hit "runner outcomes" modal collects per-runner held / thrown-out
   * choices and the parent emits the HIT plus linked BASERUNNER_OUT /
   * BASERUNNER_ADVANCE events in one coordinated submission. Falls back to
   * onRecordHit when omitted or when no runners are on base (one-tap path).
   */
  onRecordHitWithRunnerOutcomes?: (
    hitType: HitType,
    outcomes: RunnerOutcome[],
    trajectory: HitTrajectory,
  ) => void;
  /**
   * Optional: when present, a sac fly or sac bunt with runners on opens the
   * same runner-outcome prompt (OBR 9.08 enforced — a sac fly needs a run, a
   * sac bunt a runner advancing) and the parent records the sacrifice plus
   * linked runner events. `outType` is the trajectory from the Out →
   * "was it a sacrifice?" path, null from the Sac buttons. Falls back to
   * onRecordSacFly / onRecordSacBunt (and their FromOut variants) when omitted.
   */
  onRecordSacrificeWithRunnerOutcomes?: (
    kind: 'sac_fly' | 'sac_bunt',
    outcomes: RunnerOutcome[],
    outType: BattedOutType | null,
    /**
     * On a time play (a runner out ends the inning while runs cross), the
     * scorer's answer per crossing runner, by starting base: true when his
     * run scored before the third out. Unset when not asked.
     */
    scoredBeforeThirdOut: Partial<Record<Base, boolean>> | undefined,
  ) => void;
  onRecordOut: (outType: BattedOutType) => void;
  // Walk and Strikeout no longer have manual buttons — auto-completion lives
  // in the parent's pitch handler. handleStrikeout is still passed because the
  // D3K modal's "Caught (regular K)" option resolves to a regular STRIKEOUT.
  onRecordStrikeout: () => void;
  onRecordError: (errorBy: number) => void;
  onRecordCatcherInterference: () => void;
  onRecordSacFly: () => void;
  onRecordSacBunt: () => void;
  /** Sac fly may be credited — OBR 9.08(d). Hidden when false. Computed by
   *  the caller via `sacrificeEligibility` before the batted-ball trajectory
   *  is known, so this gates the in-play sheet's button only. Required —
   *  and deliberately has no permissive default — because this and its two
   *  sibling sac props exist to prevent an ineligible sacrifice from ever
   *  being offered; a caller that forgets one must fail to compile rather
   *  than silently fall back to "always eligible". */
  sacFlyEligible: boolean;
  /** Sac bunt may be credited — OBR 9.08(a). Hidden when false. */
  sacBuntEligible: boolean;
  /**
   * Re-derives sacrifice eligibility once the out's trajectory is known
   * (the post-out "was this a sacrifice?" prompt). Delegates back to the
   * caller — which owns `gameState` and calls `sacrificeEligibility` from
   * `@baseball/shared` — so the OBR 9.08 rule stays defined in exactly one
   * place instead of being re-derived here. Required, with no fallback to
   * the trajectory-agnostic `sacFlyEligible`/`sacBuntEligible` above: those
   * flags are computed with no trajectory, which the shared rule treats as
   * non-disqualifying, so falling back to them here would silently re-offer
   * a sac fly on a groundout — the exact bug this gating exists to prevent.
   */
  sacEligibilityForTrajectory: (trajectory: HitTrajectory | undefined) => SacrificeEligibility;
  /** Sacrifice fly chosen via the in-Out follow-up — carries the trajectory
   *  the scorer initially picked (groundout/flyout/lineout/popout/other) so
   *  the recorded payload preserves that context. */
  onRecordSacFlyFromOut?: (outType: BattedOutType) => void;
  /** Sacrifice bunt chosen via the in-Out follow-up — same trajectory carry-over. */
  onRecordSacBuntFromOut?: (outType: BattedOutType) => void;
  onRecordFieldersChoice: (runnerId: string, fromBase: Base) => void;
  /** Runner thrown out advancing during a play (e.g., on a hit, sac fly,
   *  wild pitch). Records BASERUNNER_OUT for the chosen runner, with the
   *  putout order the scorer entered (empty when skipped). */
  onRecordRunnerOut: (runnerId: string, fromBase: Base, fieldingSequence: number[]) => void;
  onRecordWildPitch: () => void;
  onRecordPassedBall: () => void;
  onRecordBalk: () => void;
  /**
   * Null when no runner was on base. Otherwise the runner put out with the
   * batter, whether the ball was caught in the air (a caught ball forces
   * nobody) and, when a runner was left on 3rd, whether he scored.
   */
  onRecordDoublePlay: (runnerOut: DoublePlayPick | null) => void;
  onRecordTriplePlay: () => void;
  /**
   * Whether a multiple-out play is possible from the current situation.
   * Computed by multipleOutEligibility in @baseball/shared — a double play
   * needs a runner to retire and two outs left in the half, a triple play
   * needs two runners and a clean inning.
   */
  doublePlayEligible: boolean;
  /** Outs before this play. With it, a sacrifice whose runner out ends the inning while a run crosses asks which came first (OBR 5.08(a)). */
  outs?: number;
  triplePlayEligible: boolean;
  onRecordPitchingChange: (newPitcherId: string) => void;
  onRecordPinchHitter: (newBatterId: string) => void;
  /** Defensive substitution: replace one fielder with another, optionally taking a new position. */
  onRecordDefensiveSub?: (outPlayerId: string, inPlayerId: string, newPosition?: string) => void;
  /** Position change: same player moves to a new defensive position. */
  onRecordPositionChange?: (playerId: string, newPosition: string) => void;
  /** Add a batter to the end of the order mid-game (late arrival, courtesy player). */
  onRecordAddBatter?: (newBatterId: string) => void;
  /** Player ids in the active batting order (subs folded in) — excluded from the Pinch Hitter and Add Batter pickers. */
  activeBattingOrderPlayerIds?: ReadonlyArray<string>;
  /** Batters dropped from the order (out for the rest of the game) — excluded from every incoming-player picker. */
  droppedBatterIds?: ReadonlyArray<string>;
  /** Everyone who has held a batting slot this game (`getLineupExtensionHistory`) — the extension rules keep them out of Add Batter. */
  lineupExtensionHistoryIds?: ReadonlyArray<string>;
  /** Current defensive alignment, shown above the defensive-sub / position-change pickers. */
  defensiveLineup?: DefensiveLineup | null;
  roster: RosterPlayer[];
  /** Per-player game pitch totals + compliance level, shown as badges in the
   *  pitching-change picker so the coach sees who is near/over their limit. */
  pitcherBadges?: Record<string, { count: number; level: 'ok' | 'warning' | 'danger' | 'over' }>;
  onUndoLastEvent: () => void;
  runnersOnBase: { base: Base; runnerId: string }[];
  onRecordDroppedThirdStrike?: (details: DroppedThirdStrikeDetails) => void;
  // Controlled modal state — parent opens the modal automatically when a
  // 3rd-strike pitch is recorded with D3K eligibility (per OBR 5.05(a)(2)).
  d3kModalOpen?: boolean;
  setD3KModalOpen?: (open: boolean) => void;
}

// Task 12 fix round 2 (review: task-12-review.md Critical finding).
//
// Round 1 gave the modifiers pane a `minHeight` floor. That closed the
// original bug (the pane shrinking past its own content with no visual
// cue) but opened a worse one: the wrapping View had no `flexGrow`, and a
// `flex:1` ScrollView reports ~0 intrinsic size to Yoga's measurement
// pass, so the wrapper rendered at *exactly* `minHeight` — never more,
// never less. None of its siblings in the column (`RunnersPanel`,
// `PitchCountStrip`, the outcome buttons below) set `flexShrink`, and RN's
// Yoga defaults `flexShrink` to 0 (unlike web CSS's default of 1), so none
// of them could give up space either. On phone portrait, `BookPane`/
// `ActionPane` are pass-throughs with no ScrollView anywhere in the
// column, so a floor that refuses to shrink further has nowhere to push
// its overflow except off the bottom of the screen — worst case, past the
// Ball/Strike/Foul/In-Play buttons that are tapped on every pitch.
//
// The fix removes the floor entirely and goes back to a plain
// `flexShrink: 1, flexBasis: auto` item (no `flex: 1`, no `minHeight`) —
// this is what the pane had *before* Task 12 round 1, and it is the only
// item in this column with any `flexShrink` at all, so it is guaranteed
// to absorb 100% of any deficit before an unshrinkable sibling ever
// moves: `flexBasis: auto` sizes the pane to its actual content (both
// sections fully visible with no floor needed, e.g. iPad landscape) when
// there's room, and standard flexbox shrink distributes 100% of any
// negative free space onto it alone, down to 0 if the screen genuinely
// can't fit it, precisely because it's the sole `flexShrink` participant.
// The primary outcome buttons (`flexShrink: 0` via RN's default, packed to the bottom by `flex-end`)
// can therefore never be displaced — there is nothing left in this column
// that could push them, once the modifiers pane has nothing left to give.
//
// What replaces the floor as the "don't let a clip look complete" guard
// is the measured overflow affordance below (`modifiersOverflowing`),
// which now reflects the pane's *real* rendered height in every case
// (it no longer gets pinned at a constant regardless of actual space) —
// so a squeeze that used to be invisible now reliably shows "Scroll for
// more" instead, whether the squeeze is small (a few pixels) or total
// (the pane rendered at ~0).

const PITCH_TYPES: Array<{ label: string; value: PitchType }> = [
  { label: 'FB', value: PitchType.FASTBALL },
  { label: 'CB', value: PitchType.CURVEBALL },
  { label: 'SL', value: PitchType.SLIDER },
  { label: 'CH', value: PitchType.CHANGEUP },
  { label: 'SI', value: PitchType.SINKER },
  { label: 'CT', value: PitchType.CUTTER },
  { label: 'SP', value: PitchType.SPLITTER },
  { label: 'KN', value: PitchType.KNUCKLEBALL },
];

const FIELDER_POSITIONS: Array<{ label: string; position: number }> = [
  { label: 'P',  position: 1 },
  { label: 'C',  position: 2 },
  { label: '1B', position: 3 },
  { label: '2B', position: 4 },
  { label: '3B', position: 5 },
  { label: 'SS', position: 6 },
  { label: 'LF', position: 7 },
  { label: 'CF', position: 8 },
  { label: 'RF', position: 9 },
];

const HIT_TYPES: Array<{ label: string; emoji: string; hitType: HitType; color: string }> = [
  { label: '1B', emoji: '⚾', hitType: HitType.SINGLE, color: 'bg-blue-600' },
  { label: '2B', emoji: '⚾⚾', hitType: HitType.DOUBLE, color: 'bg-indigo-600' },
  { label: '3B', emoji: '⚾⚾⚾', hitType: HitType.TRIPLE, color: 'bg-purple-600' },
  { label: 'HR', emoji: '💥', hitType: HitType.HOME_RUN, color: 'bg-amber-600' },
];

/** "How was it hit?" — the web scorer's three trajectories, in its order. */
const HIT_TRAJECTORIES: Array<{ label: string; trajectory: HitTrajectory }> = [
  { label: 'Ground ball', trajectory: HitTrajectory.GROUND_BALL },
  { label: 'Line drive', trajectory: HitTrajectory.LINE_DRIVE },
  { label: 'Fly ball', trajectory: HitTrajectory.FLY_BALL },
];

/**
 * Primary pitch and plate-appearance input interface.
 * Records individual pitches (ball/strike/foul) and plate outcomes (hit/out/walk/K).
 */
export function PitchInput({
  onRecordPitch,
  trackPitchType = true,
  trackPitchLocation = false,
  trackHitLocation = false,
  onBattedBall,
  onRecordHit,
  onRecordHitWithRunnerOutcomes,
  onRecordSacrificeWithRunnerOutcomes,
  onRecordOut,
  onRecordStrikeout,
  onRecordError,
  onRecordCatcherInterference,
  onRecordSacFly,
  onRecordSacBunt,
  sacFlyEligible,
  sacBuntEligible,
  sacEligibilityForTrajectory,
  onRecordSacFlyFromOut,
  onRecordSacBuntFromOut,
  onRecordFieldersChoice,
  onRecordRunnerOut,
  onRecordWildPitch,
  onRecordPassedBall,
  onRecordBalk,
  onRecordDoublePlay,
  onRecordTriplePlay,
  doublePlayEligible,
  triplePlayEligible,
  outs,
  onRecordPitchingChange,
  onRecordPinchHitter,
  onRecordDefensiveSub,
  onRecordPositionChange,
  onRecordAddBatter,
  activeBattingOrderPlayerIds,
  droppedBatterIds,
  lineupExtensionHistoryIds,
  defensiveLineup,
  roster,
  pitcherBadges,
  onUndoLastEvent,
  runnersOnBase,
  onRecordDroppedThirdStrike,
  d3kModalOpen = false,
  setD3KModalOpen,
}: PitchInputProps) {
  const showD3KModal = d3kModalOpen;
  const setShowD3KModal = setD3KModalOpen ?? (() => {});
  // Overflow tracking for the modifiers pane's explicit scroll affordance.
  // Only shown once we've actually measured that content exceeds the
  // rendered height, and hidden again once the scorer has scrolled to see
  // the rest — so it never appears on a layout that already fits
  // everything, but never lets a genuinely clipped state look complete
  // either. This is now the *only* guard against a silent clip (see the
  // comment above the render for why there is no minHeight floor
  // alongside it).
  const modifiersContainerHeight = useRef(0);
  const modifiersContentHeight = useRef(0);
  const [modifiersOverflowing, setModifiersOverflowing] = useState(false);
  const [modifiersAtBottom, setModifiersAtBottom] = useState(false);
  function updateModifiersOverflow() {
    setModifiersOverflowing(
      modifiersContainerHeight.current > 0 &&
        modifiersContentHeight.current > modifiersContainerHeight.current + 1,
    );
  }
  const [showFCModal, setShowFCModal] = useState(false);
  const [showRunnerOutModal, setShowRunnerOutModal] = useState(false);
  // A play awaiting per-runner outcome confirmation — a hit, or a sacrifice
  // (with the out type when it came through the Out modal). null = prompt
  // closed. The choices map is keyed by the runner's base, not runnerId: two
  // runners can share an id (e.g. hits credited to one batter when no batting
  // order is set), but never a base.
  const [pendingRunnerPlay, setPendingRunnerPlay] = useState<
    | { kind: 'hit'; hitType: HitType; trajectory: HitTrajectory }
    | { kind: 'sac_fly' | 'sac_bunt'; outType: BattedOutType | null }
    | null
  >(null);
  // The hit waiting on "How was it hit?" (after the field pop-up). null = closed.
  const [hitAwaitingTrajectory, setHitAwaitingTrajectory] = useState<HitType | null>(null);
  const outcomePlay: RunnerOutcomePlay | null = pendingRunnerPlay
    ? pendingRunnerPlay.kind === 'hit'
      ? { kind: 'hit', hitType: pendingRunnerPlay.hitType }
      : { kind: pendingRunnerPlay.kind }
    : null;
  const [runnerOutcomeChoices, setRunnerOutcomeChoices] = useState<
    Partial<Record<Base, RunnerOutcome>>
  >({});
  // The scorer's answers on a sacrifice time play, per crossing runner by
  // starting base: did his run score before the third out?
  const [scoredBeforeThirdOut, setScoredBeforeThirdOut] = useState<Partial<Record<Base, boolean>>>({});
  // The sacrifice question for an out just entered: shown while set.
  const [pendingOutType, setPendingOutType] = useState<BattedOutType | null>(null);
  const [showErrorModal, setShowErrorModal] = useState(false);
  const [showDPModal, setShowDPModal] = useState(false);
  // Double-play picker: ground or caught, then the retired runner, then
  // (with a runner left on 3rd) whether he scored.
  const [dpBallCaught, setDpBallCaught] = useState(false);
  const [dpRetired, setDpRetired] = useState<{ runnerId: string; base: Base } | null>(null);
  const [subModal, setSubModal] = useState<
    null | 'pinch_hitter' | 'pitching_change' | 'defensive' | 'position_change' | 'add_batter'
  >(null);
  // Defensive-sub / position-change picker state.
  const [defSubOutId, setDefSubOutId] = useState<string>('');
  const [defSubInId, setDefSubInId] = useState<string>('');
  const [defSubPosition, setDefSubPosition] = useState<string>('');
  const [selectedPitchType, setSelectedPitchType] = useState<PitchType | null>(null);
  // Strike-zone cell 1-9, or 0 for a pitch outside the zone. null = not picked.
  const [selectedZone, setSelectedZone] = useState<number | null>(null);
  // Branch sheets opened from the primary surface.
  const [showInPlaySheet, setShowInPlaySheet] = useState(false);
  // Hit location. The field pop-up request for the outcome just tapped —
  // whether a fielder applies (not on a home run) and that outcome's own next
  // step — and what the pop-up captured for the play in progress.
  //
  // The capture is a ref, not state: Next stores it and runs the outcome's
  // next step in the same tick, and an outcome that records immediately (a
  // home run, a single with the bases empty, a sac fly) reaches commitInPlay
  // before any re-render, where state would still read null.
  // For a batted out the pop-up also takes the play itself (`play`, `onPlay`);
  // Skip then runs `proceed`, which opens the play sheet with no diagram.
  const [fieldRequest, setFieldRequest] = useState<null | {
    fielderApplies: boolean;
    /** False for a hit: "Hard hit ball?" is asked with "How was it hit?" instead. */
    asksHardHit: boolean;
    proceed: () => void;
    play?: FieldPlay;
    onPlay?: (result: FieldPlayResult) => void;
  }>(null);
  const battedBallRef = useRef<BattedBall | null>(null);
  // "Hard hit ball?" for the play in progress. State draws the buttons; the
  // ref is what commitInPlay reads, because the next-step callbacks above are
  // created before the scorer answers. Only setHardHit writes either.
  const [hardHitAnswer, setHardHitAnswer] = useState<HardHitAnswer>(null);
  const hardHitRef = useRef<HardHitAnswer>(null);
  const hardHitControl: HardHitControl = { value: hardHitAnswer, onChange: setHardHit };
  // A batted out entered without the diagram (Skip, or no hit location).
  const [playSheet, setPlaySheet] = useState<null | {
    play: FieldPlay;
    finish: (result: EnteredPlay) => void;
  }>(null);
  // The fielding sequence of a batted out waiting on one more answer: the
  // sacrifice question, a sacrifice's runner outcomes or the double-play runner.
  const enteredSequenceRef = useRef<number[] | undefined>(undefined);
  // The putout-order step for a runner thrown out on a play — one runner at a
  // time; `finish` moves on to the next runner or records the play.
  const [putoutStep, setPutoutStep] = useState<null | {
    runnerId: string;
    fromBase: Base;
    /** On a hit (relay from the outfield) or from the Runner Out sheet (no batted ball). */
    play: 'runner_thrown_out' | 'runner_out';
    /** Where he was put out, when the scorer said (a sacrifice); a hit doesn't ask. */
    atBase?: 2 | 3 | 4;
    firstFielder: number | null;
    finish: (sequence: number[]) => void;
  }>(null);
  const [showRunnersSheet, setShowRunnersSheet] = useState(false);
  const [showSubsSheet, setShowSubsSheet] = useState(false);
  const fcEligible = runnersOnBase.length > 0;

  // Sacrifice eligibility once the out's trajectory is known (post-out
  // prompt). Always delegates to the caller-supplied `sacEligibilityForTrajectory`
  // — required, no fallback — so this never re-derives OBR 9.08 itself and
  // never falls back to the trajectory-agnostic flags (which would silently
  // re-permit e.g. a sac fly on a groundout).
  function sacEligibilityForOutType(outType: BattedOutType): SacrificeEligibility {
    const trajectory = trajectoryForOutType(outType);
    return sacEligibilityForTrajectory(trajectory);
  }

  function setHardHit(answer: HardHitAnswer) {
    hardHitRef.current = answer;
    setHardHitAnswer(answer);
  }

  /**
   * Close the branch sheet, then run the action. Several actions open a
   * follow-up modal (Out, Error, Fielder's Choice…) and two Modals visible
   * at once stack awkwardly on iOS, so the sheet always closes first.
   */
  function runFromSheet(close: (open: boolean) => void, action: () => void) {
    close(false);
    action();
  }

  // In play starts a fresh play: whatever an abandoned play captured is
  // dropped, so it can never attach to this one.
  function openInPlay() {
    battedBallRef.current = null;
    enteredSequenceRef.current = undefined;
    setHardHit(null);
    setShowInPlaySheet(true);
  }

  // Every batted-ball outcome button goes through here: the field comes next,
  // at the same moment for every play, then the outcome's own next step.
  function chooseBattedBall(proceed: () => void, options: { fielderApplies?: boolean; asksHardHit?: boolean } = {}) {
    battedBallRef.current = null;
    if (!trackHitLocation) {
      proceed();
      return;
    }
    setFieldRequest({
      fielderApplies: options.fielderApplies ?? true,
      asksHardHit: options.asksHardHit ?? true,
      proceed,
    });
  }

  function continueFromField(captured: BattedBall | null) {
    const request = fieldRequest;
    setFieldRequest(null);
    battedBallRef.current = captured;
    request?.proceed();
  }

  // Every in-play terminal handler is invoked through here. It hands the
  // captured batted ball to the receiver first — or {} when there is none —
  // with the out's fielding sequence when one was entered and the scorer's
  // hard-hit answer, then records. Both are consumed either way.
  function commitInPlay(record: () => void, sequence?: number[]) {
    const captured = battedBallRef.current;
    const hardHit = hardHitRef.current;
    battedBallRef.current = null;
    setHardHit(null);
    onBattedBall?.(battedBallPayloadFields(captured, sequence, hardHit));
    record();
  }

  /**
   * A batted out (Out, sacrifices, double and triple plays): entered in the
   * field pop-up when the game tracks hit location, else — or after Skip —
   * in the play sheet with no diagram. `finish` gets the ball (null without
   * a location), the sequence and, for an Out, its kind.
   */
  function enterBattedOut(play: FieldPlay, finish: (result: EnteredPlay) => void) {
    battedBallRef.current = null;
    const openSheet = () => setPlaySheet({ play, finish });
    if (!trackHitLocation) {
      openSheet();
      return;
    }
    setFieldRequest({
      fielderApplies: true,
      asksHardHit: true,
      proceed: openSheet,
      play,
      onPlay: (result) => {
        setFieldRequest(null);
        finish(result);
      },
    });
  }

  function finishOut({ battedBall, sequence, outKind }: EnteredPlay) {
    battedBallRef.current = battedBall;
    handleOutPick(outKind ?? 'other', sequence);
  }

  /** Sac fly or sac bunt: the out is entered; the runners, when on, come next. */
  function finishSacrificeEntry(kind: 'sac_fly' | 'sac_bunt', recordPlain: () => void) {
    return ({ battedBall, sequence }: EnteredPlay) => {
      battedBallRef.current = battedBall;
      enteredSequenceRef.current = sequence;
      startSacrifice(kind, null, recordPlain);
    };
  }

  /** Triple play: nothing more to ask. */
  function finishPlayWith(record: () => void) {
    return ({ battedBall, sequence }: EnteredPlay) => {
      battedBallRef.current = battedBall;
      commitInPlay(record, sequence);
    };
  }

  function finishDoublePlayEntry({ battedBall, sequence }: EnteredPlay) {
    battedBallRef.current = battedBall;
    enteredSequenceRef.current = sequence;
    handleDPTap();
  }

  // HBP and catcher's interference aren't batted balls: nothing to locate or
  // to call hard hit.
  function discardBattedBall() {
    battedBallRef.current = null;
    setHardHit(null);
  }

  function handlePitchOutcome(outcome: PitchOutcome) {
    onRecordPitch(
      outcome,
      trackPitchType ? selectedPitchType ?? undefined : undefined,
      trackPitchLocation ? selectedZone ?? undefined : undefined,
    );
    // Both selections latch only until the pitch is recorded.
    setSelectedPitchType(null);
    setSelectedZone(null);
  }

  function handleErrorPick(errorBy: number) {
    setShowErrorModal(false);
    commitInPlay(() => onRecordError(errorBy));
  }

  function handleDPTap() {
    if (runnersOnBase.length === 0) {
      // No runners to force out; fall through to ambiguous DP (legacy).
      commitInPlay(() => onRecordDoublePlay(null), takeEnteredSequence());
    } else {
      setDpBallCaught(false);
      setDpRetired(null);
      setShowDPModal(true);
    }
  }

  function handleDPPick(runnerId: string, base: Base) {
    const runnerLeftOnThird = base !== 3 && runnersOnBase.some((r) => r.base === 3);
    if (runnerLeftOnThird) {
      setDpRetired({ runnerId, base });
      return;
    }
    finishDoublePlay({ runnerId, base, ballCaught: dpBallCaught });
  }

  function handleDPThirdRunner(scored: boolean) {
    if (!dpRetired) return;
    finishDoublePlay({ ...dpRetired, ballCaught: dpBallCaught, runnerFromThirdScored: scored });
  }

  function finishDoublePlay(pick: DoublePlayPick) {
    setShowDPModal(false);
    setDpRetired(null);
    commitInPlay(() => onRecordDoublePlay(pick), takeEnteredSequence());
  }

  function handleSubPick(playerId: string) {
    const mode = subModal;
    setSubModal(null);
    if (mode === 'pinch_hitter') onRecordPinchHitter(playerId);
    else if (mode === 'pitching_change') onRecordPitchingChange(playerId);
    else if (mode === 'add_batter' && onRecordAddBatter) onRecordAddBatter(playerId);
  }

  function openDefensiveSubModal() {
    setDefSubOutId('');
    setDefSubInId('');
    setDefSubPosition('');
    setSubModal('defensive');
  }

  function openPositionChangeModal() {
    setDefSubOutId('');
    setDefSubPosition('');
    setSubModal('position_change');
  }

  function submitDefensiveSub() {
    if (!onRecordDefensiveSub || !defSubOutId || !defSubInId) return;
    onRecordDefensiveSub(defSubOutId, defSubInId, defSubPosition || undefined);
    setSubModal(null);
  }

  function submitPositionChange() {
    if (!onRecordPositionChange || !defSubOutId || !defSubPosition) return;
    onRecordPositionChange(defSubOutId, defSubPosition);
    setSubModal(null);
  }

  function handleFCPick(runnerId: string, fromBase: Base) {
    setShowFCModal(false);
    commitInPlay(() => onRecordFieldersChoice(runnerId, fromBase));
  }

  /** Runner Out sheet → the putout-order step for that runner → record. */
  function handleRunnerOutPick(runnerId: string, fromBase: Base) {
    setShowRunnerOutModal(false);
    // No batted ball belongs to this out, so there is no fielder to start from.
    setPutoutStep({
      runnerId,
      fromBase,
      play: 'runner_out',
      firstFielder: null,
      finish: (sequence) => onRecordRunnerOut(runnerId, fromBase, sequence),
    });
  }

  /**
   * Ask for the putout order of each thrown-out runner in turn, lead runner
   * first, then hand back every sequence at once so the play is recorded in
   * one go. The batted ball's first fielder seeds each sequence — the relay
   * almost always starts with whoever fielded the hit.
   */
  function askPutoutOrder(
    runners: { runnerId: string; fromBase: Base; atBase?: 2 | 3 | 4 }[],
    firstFielder: number | null,
    done: (sequencesByBase: Map<Base, number[]>) => void,
    collected: Map<Base, number[]> = new Map(),
  ) {
    const [next, ...rest] = runners;
    if (!next) {
      done(collected);
      return;
    }
    setPutoutStep({
      ...next,
      play: 'runner_thrown_out',
      firstFielder,
      finish: (sequence) =>
        askPutoutOrder(rest, firstFielder, done, new Map(collected).set(next.fromBase, sequence)),
    });
  }

  /**
   * The scorer answered "How was it hit?": carry on with the hit that was
   * waiting on it.
   */
  function handleHitTrajectoryPick(trajectory: HitTrajectory) {
    const hitType = hitAwaitingTrajectory;
    setHitAwaitingTrajectory(null);
    if (hitType !== null) handleHitTap(hitType, trajectory);
  }

  /** Cancel on "How was it hit?": nothing is recorded, and the location and hard-hit answer are dropped. */
  function cancelHitTrajectory() {
    setHitAwaitingTrajectory(null);
    discardBattedBall();
  }

  /**
   * A single, double, triple or home run once its trajectory is known. With
   * runners on, opens the per-runner outcome prompt (every runner seeded to
   * the standard advance); otherwise records the hit straight through.
   */
  function handleHitTap(hitType: HitType, trajectory: HitTrajectory) {
    const supportsOutcomes = !!onRecordHitWithRunnerOutcomes;
    const needsPrompt =
      supportsOutcomes &&
      runnersOnBase.length > 0 &&
      (hitType === HitType.SINGLE || hitType === HitType.DOUBLE || hitType === HitType.TRIPLE);
    if (!needsPrompt) {
      commitInPlay(() => onRecordHit(hitType, trajectory));
      return;
    }
    seedRunnerChoices();
    setPendingRunnerPlay({ kind: 'hit', hitType, trajectory });
  }

  /** Every runner starts on the play's standard outcome. */
  function seedRunnerChoices() {
    const seed: Partial<Record<Base, RunnerOutcome>> = {};
    for (const r of runnersOnBase) {
      seed[r.base] = { runnerId: r.runnerId, fromBase: r.base, kind: 'auto' };
    }
    setRunnerOutcomeChoices(seed);
    setScoredBeforeThirdOut({});
  }

  /**
   * A sac fly or sac bunt (after the out is entered): with runners on and a
   * caller that takes runner outcomes, open the prompt; otherwise record it
   * straight through with `recordPlain`.
   */
  function startSacrifice(kind: 'sac_fly' | 'sac_bunt', outType: BattedOutType | null, recordPlain: () => void) {
    if (!onRecordSacrificeWithRunnerOutcomes || runnersOnBase.length === 0) {
      commitInPlay(recordPlain, takeEnteredSequence());
      return;
    }
    seedRunnerChoices();
    setPendingRunnerPlay({ kind, outType });
  }

  /** Sets one runner's outcome in the prompt, keyed by base (ids can repeat). */
  function setRunnerChoice(
    runnerId: string,
    fromBase: Base,
    choice:
      | { kind: 'auto' }
      | { kind: 'held'; toBase: 1 | 2 | 3 }
      | { kind: 'advanced'; toBase: 3 | 4 }
      | { kind: 'thrown_out'; atBase?: 2 | 3 | 4 },
  ) {
    setRunnerOutcomeChoices((prev) => ({ ...prev, [fromBase]: { runnerId, fromBase, ...choice } }));
  }

  // Whether the choices on screen can all be true on one play. Recomputed
  // each render: a choice for one runner can make another's impossible (a
  // runner from second held at third on a double leaves the runner from
  // first nowhere to finish), which no per-runner option list can show.
  const runnerEvaluation = outcomePlay
    ? evaluatePlayRunnerOutcomes(
        outcomePlay,
        runnersOnBase.map(({ base }) => ({
          fromBase: base,
          choice: runnerOutcomeChoices[base] ?? { kind: 'auto' as const },
        })),
        outcomePlay.kind !== 'hit' && outs !== undefined ? { outsBefore: outs, scoredBeforeThirdOut } : undefined,
      )
    : null;

  /**
   * Confirm on the runner-outcome prompt: asks the putout order for each
   * thrown-out runner, then records the play with every outcome at once.
   */
  function confirmRunnerPlay() {
    if (runnerEvaluation?.error) return;
    const pending = pendingRunnerPlay;
    const outcomes = Object.values(runnerOutcomeChoices).filter(
      (o): o is RunnerOutcome => o !== undefined,
    );
    const timePlayAnswer = runnerEvaluation?.timePlayRunners
      ? Object.fromEntries(runnerEvaluation.timePlayRunners.map((b) => [b, scoredBeforeThirdOut[b]]))
      : undefined;
    setPendingRunnerPlay(null);
    setRunnerOutcomeChoices({});
    setScoredBeforeThirdOut({});
    if (!pending) return;

    const thrownOut = outcomes
      .flatMap((o) => {
        if (o.kind !== 'thrown_out') return [];
        // A sacrifice puts him out at the next base unless the scorer picked another.
        const atBase = pending.kind === 'hit' ? undefined : (o.atBase ?? ((o.fromBase + 1) as 2 | 3 | 4));
        return [{ runnerId: o.runnerId, fromBase: o.fromBase, atBase }];
      })
      .sort((a, b) => b.fromBase - a.fromBase);
    askPutoutOrder(thrownOut, battedBallRef.current?.firstFielder ?? null, (sequences) => {
      const withSequences = outcomes.map((o) => {
        const sequence = sequences.get(o.fromBase);
        return o.kind === 'thrown_out' && sequence && sequence.length > 0
          ? { ...o, fieldingSequence: sequence }
          : o;
      });
      if (pending.kind === 'hit') {
        const record = onRecordHitWithRunnerOutcomes;
        if (record) {
          commitInPlay(() => record(pending.hitType, withSequences, pending.trajectory));
        }
        return;
      }
      const record = onRecordSacrificeWithRunnerOutcomes;
      if (!record) return;
      commitInPlay(
        () => record(pending.kind, withSequences, pending.outType, timePlayAnswer),
        takeEnteredSequence(),
      );
    });
  }

  /** Cancel on the runner-outcome prompt: nothing is recorded. */
  function cancelRunnerPlay() {
    setPendingRunnerPlay(null);
    setRunnerOutcomeChoices({});
    setScoredBeforeThirdOut({});
  }

  // Step 1: scorer picks the trajectory of the out. When neither sacrifice
  // is possible (e.g. 2 outs already, or a groundout with nobody in scoring
  // position), step 2 would render with only a "Regular out" button — skip
  // it and record the out directly instead. Otherwise stash the trajectory
  // and advance to step 2 where the scorer confirms it was a regular out or
  // upgrades it to a sacrifice fly/bunt.
  function handleOutPick(outType: BattedOutType, sequence: number[]) {
    const eligibility = sacEligibilityForOutType(outType);
    if (!eligibility.sacFly && !eligibility.sacBunt) {
      commitInPlay(() => onRecordOut(outType), sequence);
      return;
    }
    enteredSequenceRef.current = sequence;
    setPendingOutType(outType);
  }

  /** The stashed sequence of the out being finished; cleared as it is used. */
  function takeEnteredSequence(): number[] | undefined {
    const sequence = enteredSequenceRef.current;
    enteredSequenceRef.current = undefined;
    return sequence;
  }

  // Step 2 (regular path): confirm the stashed trajectory as a plain OUT.
  function confirmRegularOut() {
    if (!pendingOutType) return;
    const t = pendingOutType;
    closeOutModal();
    commitInPlay(() => onRecordOut(t), takeEnteredSequence());
  }

  /**
   * Step 2 (sac fly path): record SACRIFICE_FLY, carrying the trajectory the
   * scorer just picked as payload context — via the runner-outcome prompt
   * when runners are on (startSacrifice).
   */
  function confirmSacFlyFromOut() {
    if (!pendingOutType) return;
    const t = pendingOutType;
    closeOutModal();
    startSacrifice('sac_fly', t, () => (onRecordSacFlyFromOut ? onRecordSacFlyFromOut(t) : onRecordSacFly()));
  }

  /**
   * Step 2 (sac bunt path): record SACRIFICE_BUNT with trajectory context —
   * via the runner-outcome prompt when runners are on (startSacrifice).
   */
  function confirmSacBuntFromOut() {
    if (!pendingOutType) return;
    const t = pendingOutType;
    closeOutModal();
    startSacrifice('sac_bunt', t, () => (onRecordSacBuntFromOut ? onRecordSacBuntFromOut(t) : onRecordSacBunt()));
  }

  function closeOutModal() {
    setPendingOutType(null);
  }

  function handleD3KOutcome(details: DroppedThirdStrikeDetails) {
    setShowD3KModal(false);
    onRecordDroppedThirdStrike?.(details);
  }

  return (
    // Fills its pane from its content size (basis auto), not `flex-1` (basis
    // 0): on phones the pane is sized by its content, and a basis of 0 gave it
    // none, squeezing the outcome buttons on top of each other.
    //
    // `flex-end`: when runners on base leave a phone's pane shorter than these
    // buttons, the overflow goes up, over the read-only pitch strip, and never
    // down onto the End Inning row below. The buttons used to sit at the
    // bottom through `mt-auto`, whose margin went negative on overflow under
    // React Native 0.74's Yoga; 0.81's clamps it at 0, and Yoga ignores
    // `justifyContent` while any child has an auto margin. So no child has
    // one: the modifiers pane grows into free space instead (keeping the
    // buttons at the bottom when there is room), and `flex-end` decides where
    // an overflow goes.
    <View
      testID="pitch-input-root"
      className="bg-slate-50"
      style={{ flexGrow: 1, flexShrink: 1, flexBasis: 'auto', justifyContent: 'flex-end' }}
    >
      {/* Modifiers — only rendered when the scorer opted in at game start.
          Placed directly above the outcome buttons so the thumb travels
          modifier → outcome in the order a pitch is actually observed.

          Deliberately no `minHeight` here — see the comment above this
          component for why a floor is the wrong tool: it pinned this pane
          to a constant height regardless of available room and had no
          reciprocal protection against the *screen* running out of space,
          which could push the primary outcome buttons off-screen with no
          scroll path on phone portrait. `flexShrink: 1` with
          `flexBasis: auto` (the default — no `flex: 1` on the ScrollView)
          sizes this pane to its full content when there's room (e.g. iPad
          landscape, both sections fully visible) and lets it give up
          space first — down to 0 if it must — before any unshrinkable
          sibling (`RunnersPanel`, `PitchCountStrip`, the outcome buttons
          below, all `flexShrink: 0` by RN's default) is touched. The
          measured overflow hint below is what keeps a squeezed pane from
          looking complete now — it fires off this pane's *actual*
          rendered height in every case, not a static budget. */}
      {(trackPitchType || trackPitchLocation) && (
        <View testID="modifiers-pane" style={{ flexGrow: 1, flexShrink: 1 }}>
          <ScrollView
            testID="modifiers-scroll-view"
            className="px-4 pt-3"
            style={{ flexShrink: 1 }}
            onLayout={(e) => {
              modifiersContainerHeight.current = e.nativeEvent.layout.height;
              updateModifiersOverflow();
            }}
            onContentSizeChange={(_width, height) => {
              modifiersContentHeight.current = height;
              updateModifiersOverflow();
            }}
            onScroll={(e) => {
              const { contentOffset, layoutMeasurement, contentSize } = e.nativeEvent;
              const distanceFromBottom =
                contentSize.height - (contentOffset.y + layoutMeasurement.height);
              setModifiersAtBottom(distanceFromBottom < 8);
            }}
            scrollEventThrottle={32}
            indicatorStyle="black"
          >
            {trackPitchType && (
              <View className="mb-3">
                <Text className="text-score-11px font-semibold text-slate-400 uppercase tracking-widest mb-1.5">
                  Pitch type
                </Text>
                <View className="flex-row flex-wrap gap-1.5">
                  {PITCH_TYPES.map(({ label, value }) => {
                    const selected = selectedPitchType === value;
                    return (
                      <TouchableOpacity
                        key={value}
                        className={`rounded-lg px-3 py-2 border ${
                          selected ? 'bg-slate-800 border-slate-900' : 'bg-white border-slate-300'
                        }`}
                        onPress={() => setSelectedPitchType(selected ? null : value)}
                      >
                        <Text
                          className={`text-score-xs font-bold tracking-wide ${
                            selected ? 'text-white' : 'text-slate-600'
                          }`}
                        >
                          {label}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>
            )}

            {trackPitchLocation && (
              <View className="mb-2">
                <Text className="text-score-11px font-semibold text-slate-400 uppercase tracking-widest mb-1.5">
                  Location
                </Text>
                <StrikeZoneGrid selected={selectedZone} onSelect={setSelectedZone} />
              </View>
            )}
          </ScrollView>

          {/* Explicit scroll affordance — only rendered once onLayout /
              onContentSizeChange have actually measured that content
              exceeds the pane, and hidden again once the scorer scrolls
              to the bottom. Never appears on a layout that already fits
              everything; never lets a clipped one pass as finished. */}
          {modifiersOverflowing && !modifiersAtBottom && (
            <View
              pointerEvents="none"
              className="absolute left-0 right-0 bottom-0 items-center pb-1"
              testID="modifiers-scroll-hint"
            >
              <View className="bg-slate-800/90 rounded-full px-3 py-1">
                <Text className="text-white text-score-11px font-semibold">
                  ▾ Scroll for more
                </Text>
              </View>
            </View>
          )}
        </View>
      )}

      {/* Primary outcomes — pinned to the bottom of the screen, never
          scrolls. Ball/strike/foul is the overwhelming majority of taps in
          a live game, so it stays one tap away and inside thumb reach.
          Everything a batted ball can become lives behind "In play". */}
      <View testID="primary-outcomes" className="px-3 pt-2">
        <View className="flex-row gap-2 mb-2">
          <PrimaryAction
            label="Ball"
            tone="ball"
            onPress={() => handlePitchOutcome(PitchOutcome.BALL)}
          />
          <PrimaryAction
            label="Foul"
            tone="foul"
            onPress={() => handlePitchOutcome(PitchOutcome.FOUL)}
          />
        </View>
        <View className="flex-row gap-2 mb-2">
          <PrimaryAction
            label="Called"
            caption="strike"
            tone="strike"
            onPress={() => handlePitchOutcome(PitchOutcome.CALLED_STRIKE)}
          />
          <PrimaryAction
            label="Swinging"
            caption="strike"
            tone="strike"
            onPress={() => handlePitchOutcome(PitchOutcome.SWINGING_STRIKE)}
          />
        </View>
        <PrimaryAction
          label="In play"
          caption="hit · out · reached"
          tone="inPlay"
          full
          onPress={openInPlay}
        />
      </View>

      {/* Everything infrequent — one row of sheets, out of the hot path. */}
      <View className="flex-row gap-2 px-3 pt-2 pb-3">
        <BranchButton label="Runners" onPress={() => setShowRunnersSheet(true)} />
        <BranchButton label="Subs" onPress={() => setShowSubsSheet(true)} />
        <BranchButton label="↩ Undo" onPress={onUndoLastEvent} />
      </View>

      {/* In play — what the batted ball became. Grouped the way a scorer
          thinks about it: did the batter hit safely, make an out, or reach
          without a hit? */}
      <ActionSheet
        visible={showInPlaySheet}
        title="In play"
        subtitle="What happened to the batter?"
        onClose={() => setShowInPlaySheet(false)}
      >
        <SheetGroup label="Hit">
          <View className="flex-row flex-wrap gap-2">
            {HIT_TYPES.map(({ label, emoji, hitType, color }) => (
              <OutcomeButton
                key={hitType}
                label={label}
                emoji={emoji}
                onPress={() => runFromSheet(setShowInPlaySheet, () => chooseBattedBall(() => setHitAwaitingTrajectory(hitType), { fielderApplies: hitType !== HitType.HOME_RUN, asksHardHit: false }))}
                color={color}
              />
            ))}
          </View>
        </SheetGroup>

        <SheetGroup label="Out">
          <View className="flex-row flex-wrap gap-2">
            <OutcomeButton label="Out" emoji="✋" onPress={() => runFromSheet(setShowInPlaySheet, () => enterBattedOut('out', finishOut))} color="bg-gray-600" />
            {sacFlyEligible && (
              <OutcomeButton label="Sac Fly" emoji="SF" onPress={() => runFromSheet(setShowInPlaySheet, () => enterBattedOut('sac_fly', finishSacrificeEntry('sac_fly', onRecordSacFly)))} color="bg-teal-600" />
            )}
            {sacBuntEligible && (
              <OutcomeButton label="Sac Bunt" emoji="SH" onPress={() => runFromSheet(setShowInPlaySheet, () => enterBattedOut('sac_bunt', finishSacrificeEntry('sac_bunt', onRecordSacBunt)))} color="bg-teal-700" />
            )}
            {doublePlayEligible && (
              <OutcomeButton label="Double Play" emoji="DP" onPress={() => runFromSheet(setShowInPlaySheet, () => enterBattedOut('double_play', finishDoublePlayEntry))} color="bg-zinc-700" />
            )}
            {triplePlayEligible && (
              <OutcomeButton label="Triple Play" emoji="TP" onPress={() => runFromSheet(setShowInPlaySheet, () => enterBattedOut('triple_play', finishPlayWith(onRecordTriplePlay)))} color="bg-zinc-800" />
            )}
          </View>
        </SheetGroup>

        <SheetGroup label="Reached base">
          <View className="flex-row flex-wrap gap-2">
            <OutcomeButton label="Error" emoji="E" onPress={() => runFromSheet(setShowInPlaySheet, () => chooseBattedBall(() => setShowErrorModal(true)))} color="bg-orange-600" />
            <OutcomeButton label="Hit by pitch" emoji="HBP" onPress={() => runFromSheet(setShowInPlaySheet, () => { discardBattedBall(); handlePitchOutcome(PitchOutcome.HIT_BY_PITCH); })} color="bg-orange-500" />
            <OutcomeButton label="Catcher Int." emoji="CI" onPress={() => runFromSheet(setShowInPlaySheet, () => { discardBattedBall(); onRecordCatcherInterference(); })} color="bg-rose-500" />
            {fcEligible && (
              <OutcomeButton label="Fielder's Choice" emoji="FC" onPress={() => runFromSheet(setShowInPlaySheet, () => chooseBattedBall(() => setShowFCModal(true)))} color="bg-purple-700" />
            )}
          </View>
        </SheetGroup>
      </ActionSheet>

      {/* Runners — plays that move or retire runners without a batted ball. */}
      <ActionSheet
        visible={showRunnersSheet}
        title="Runners"
        subtitle="Plays that don't involve the batter"
        onClose={() => setShowRunnersSheet(false)}
      >
        <View className="flex-row flex-wrap gap-2">
          <OutcomeButton label="Wild Pitch" emoji="WP" onPress={() => runFromSheet(setShowRunnersSheet, onRecordWildPitch)} color="bg-amber-600" />
          <OutcomeButton label="Passed Ball" emoji="PB" onPress={() => runFromSheet(setShowRunnersSheet, onRecordPassedBall)} color="bg-yellow-600" />
          <OutcomeButton label="Balk" emoji="BK" onPress={() => runFromSheet(setShowRunnersSheet, onRecordBalk)} color="bg-pink-600" />
          {fcEligible && (
            <OutcomeButton label="Runner Out" emoji="RO" onPress={() => runFromSheet(setShowRunnersSheet, () => setShowRunnerOutModal(true))} color="bg-rose-700" />
          )}
        </View>
        {!fcEligible && (
          <Text className="text-slate-400 text-score-xs mt-3">
            Runner plays appear here once someone is on base.
          </Text>
        )}
      </ActionSheet>

      {/* Subs — roster changes. */}
      <ActionSheet
        visible={showSubsSheet}
        title="Substitutions"
        subtitle="Change who's in the game"
        onClose={() => setShowSubsSheet(false)}
      >
        <View className="flex-row flex-wrap gap-2">
          <OutcomeButton label="Pinch Hitter" emoji="PH" onPress={() => runFromSheet(setShowSubsSheet, () => setSubModal('pinch_hitter'))} color="bg-sky-700" />
          <OutcomeButton label="Pitching Change" emoji="🔄" onPress={() => runFromSheet(setShowSubsSheet, () => setSubModal('pitching_change'))} color="bg-sky-800" />
          {onRecordDefensiveSub && (
            <OutcomeButton label="Defensive Sub" emoji="DS" onPress={() => runFromSheet(setShowSubsSheet, openDefensiveSubModal)} color="bg-sky-900" />
          )}
          {onRecordPositionChange && (
            <OutcomeButton label="Position Change" emoji="↔" onPress={() => runFromSheet(setShowSubsSheet, openPositionChangeModal)} color="bg-indigo-700" />
          )}
          {onRecordAddBatter && (
            <OutcomeButton label="Add Batter" emoji="+" onPress={() => runFromSheet(setShowSubsSheet, () => setSubModal('add_batter'))} color="bg-emerald-700" />
          )}
        </View>
      </ActionSheet>

      {/* Dropped third strike outcome modal */}
      <AppModal
        visible={showD3KModal}
        transparent
        animationType="slide"
        onRequestClose={() => setShowD3KModal(false)}
      >
        <View className="flex-1 justify-end bg-black/50">
          <View className="bg-white rounded-t-2xl px-5 pb-8 pt-5">
            <Text className="text-score-lg font-bold text-gray-900 mb-1">
              Third Strike
            </Text>
            <Text className="text-score-sm text-gray-500 mb-4">
              Did the catcher catch it, or did it get away?
            </Text>

            <View className="gap-3">
              <TouchableOpacity
                className="bg-white border border-slate-300 rounded-xl px-5 py-4"
                onPress={() => {
                  setShowD3KModal(false);
                  onRecordStrikeout();
                }}
              >
                <Text className="text-slate-800 font-semibold">Caught (regular K)</Text>
                <Text className="text-slate-500 text-score-xs mt-0.5">
                  Catcher caught the third strike — batter is out
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                className="bg-white border border-slate-300 rounded-xl px-5 py-4"
                onPress={() => handleD3KOutcome({
                  outcome: 'thrown_out',
                  fieldingSequence: [2, 3],
                })}
              >
                <Text className="text-slate-800 font-semibold">Batter Out (K 2-3)</Text>
                <Text className="text-slate-500 text-score-xs mt-0.5">
                  Catcher threw batter out at first
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                className="bg-white border border-slate-300 rounded-xl px-5 py-4"
                onPress={() => handleD3KOutcome({
                  outcome: 'reached_on_error',
                  errorBy: 2,
                })}
              >
                <Text className="text-slate-800 font-semibold">Safe - Error</Text>
                <Text className="text-slate-500 text-score-xs mt-0.5">
                  Batter reached on fielding error
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                className="bg-white border border-slate-300 rounded-xl px-5 py-4"
                onPress={() => handleD3KOutcome({
                  outcome: 'reached_wild_pitch',
                  isWildPitch: true,
                })}
              >
                <Text className="text-slate-800 font-semibold">Safe - Wild Pitch</Text>
                <Text className="text-slate-500 text-score-xs mt-0.5">
                  Batter reached on wild pitch
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                className="bg-white border border-slate-300 rounded-xl px-5 py-4"
                onPress={() => handleD3KOutcome({
                  outcome: 'reached_wild_pitch',
                  isWildPitch: false,
                })}
              >
                <Text className="text-slate-800 font-semibold">Safe - Passed Ball</Text>
                <Text className="text-slate-500 text-score-xs mt-0.5">
                  Batter reached on passed ball
                </Text>
              </TouchableOpacity>
            </View>

            <TouchableOpacity
              className="mt-4 py-3 items-center"
              onPress={() => setShowD3KModal(false)}
            >
              <Text className="text-gray-500 font-semibold">Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </AppModal>

      {/* Double-play runner picker: which runner was also retired? */}
      <AppModal
        visible={showDPModal}
        transparent
        animationType="slide"
        onRequestClose={() => setShowDPModal(false)}
      >
        <View className="flex-1 justify-end bg-black/50">
          <View className="bg-white rounded-t-2xl px-5 pb-8 pt-5">
            <Text className="text-score-lg font-bold text-gray-900 mb-1">Double Play</Text>
            {dpRetired ? (
              <>
                <Text className="text-score-sm text-gray-500 mb-4">
                  Did the runner on 3rd score on the play?
                </Text>
                <View className="flex-row gap-3">
                  <TouchableOpacity
                    testID="dp-third-scored"
                    className="flex-1 bg-slate-800 rounded-xl px-5 py-4 items-center"
                    onPress={() => handleDPThirdRunner(true)}
                  >
                    <Text className="text-white font-semibold">Scored</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    testID="dp-third-held"
                    className="flex-1 bg-white border border-slate-300 rounded-xl px-5 py-4 items-center"
                    onPress={() => handleDPThirdRunner(false)}
                  >
                    <Text className="text-slate-800 font-semibold">Held at 3rd</Text>
                  </TouchableOpacity>
                </View>
                <TouchableOpacity className="mt-4 py-3 items-center" onPress={() => setDpRetired(null)}>
                  <Text className="text-gray-500 font-semibold">Back</Text>
                </TouchableOpacity>
              </>
            ) : (
              <>
                <View className="flex-row gap-2 mb-4">
                  {([false, true] as const).map((caught) => {
                    const selected = dpBallCaught === caught;
                    return (
                      <TouchableOpacity
                        key={caught ? 'caught' : 'ground'}
                        testID={caught ? 'dp-ball-caught' : 'dp-ball-ground'}
                        accessibilityState={{ selected }}
                        className={`flex-1 rounded-lg px-3 py-2 items-center border ${selected ? 'bg-slate-800 border-slate-800' : 'bg-white border-slate-300'}`}
                        onPress={() => setDpBallCaught(caught)}
                      >
                        <Text className={`font-semibold ${selected ? 'text-white' : 'text-slate-800'}`}>
                          {caught ? 'Caught in the air' : 'On the ground'}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
                <Text className="text-score-sm text-gray-500 mb-4">
                  Batter is out. Which runner was retired on the second out?
                </Text>
                <View className="gap-3">
                  {runnersOnBase.map(({ base, runnerId }) => (
                    <TouchableOpacity
                      key={base}
                      className="bg-white border border-slate-300 rounded-xl px-5 py-4"
                      onPress={() => handleDPPick(runnerId, base)}
                    >
                      <Text className="text-slate-800 font-semibold">
                        Runner on {base === 1 ? '1st' : base === 2 ? '2nd' : '3rd'} retired
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </>
            )}
            <TouchableOpacity className="mt-4 py-3 items-center" onPress={() => setShowDPModal(false)}>
              <Text className="text-gray-500 font-semibold">Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </AppModal>

      {/* Error fielder picker: OBR 9.12 — error must be charged to a position */}
      <AppModal
        visible={showErrorModal}
        transparent
        animationType="slide"
        onRequestClose={() => setShowErrorModal(false)}
      >
        <View className="flex-1 justify-end bg-black/50">
          <View className="bg-white rounded-t-2xl px-5 pb-8 pt-5">
            <Text className="text-score-lg font-bold text-gray-900 mb-1">Error</Text>
            <Text className="text-score-sm text-gray-500 mb-4">
              Which fielder committed the error?
            </Text>
            <View className="flex-row flex-wrap gap-2">
              {FIELDER_POSITIONS.map(({ label, position }) => (
                <TouchableOpacity
                  key={position}
                  testID={`error-position-${position}`}
                  accessibilityState={{ selected: battedBallRef.current?.firstFielder === position }}
                  className={`border rounded-xl px-4 py-3 ${battedBallRef.current?.firstFielder === position ? 'bg-blue-50 border-blue-600' : 'bg-white border-slate-300'}`}
                  onPress={() => handleErrorPick(position)}
                >
                  <Text className="text-slate-800 font-semibold">
                    {position} — {label}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
            <TouchableOpacity className="mt-4 py-3 items-center" onPress={() => setShowErrorModal(false)}>
              <Text className="text-gray-500 font-semibold">Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </AppModal>

      {/* Substitution / pitching change / defensive sub / position change */}
      <AppModal
        visible={subModal !== null}
        transparent
        animationType="slide"
        onRequestClose={() => setSubModal(null)}
      >
        <View className="flex-1 justify-end bg-black/50">
          <View className="bg-white rounded-t-2xl px-5 pb-8 pt-5" style={{ maxHeight: '90%' }}>
            <Text className="text-score-lg font-bold text-gray-900 mb-1">
              {subModal === 'pinch_hitter'   ? 'Pinch Hitter' :
               subModal === 'pitching_change' ? 'Pitching Change' :
               subModal === 'defensive'       ? 'Defensive Substitution' :
               subModal === 'position_change' ? 'Position Change' :
               subModal === 'add_batter'      ? 'Add Batter' : ''}
            </Text>
            <Text className="text-score-sm text-gray-500 mb-4">
              {subModal === 'pinch_hitter'
                ? 'Who is coming in to bat?'
                : subModal === 'pitching_change'
                ? 'Who is coming in to pitch?'
                : subModal === 'defensive'
                ? 'Replace a fielder with a player from the roster.'
                : subModal === 'position_change'
                ? 'Move a player to a different defensive position.'
                : subModal === 'add_batter'
                ? 'Add a batter to the end of the order (late arrival, courtesy player).'
                : ''}
            </Text>

            <ScrollView indicatorStyle="black" style={{ maxHeight: 540 }}>
              {(subModal === 'defensive' || subModal === 'position_change') && defensiveLineup && (
                <View className="mb-4">
                  <DefensiveDiamond lineup={defensiveLineup} />
                </View>
              )}

              {(subModal === 'pinch_hitter' || subModal === 'pitching_change' || subModal === 'add_batter') && (() => {
                // A pinch hitter or added batter comes off the bench: hide
                // players already in the active order so the coach can't
                // send in someone who is already batting.
                // Add Batter also leaves out anyone who has batted this game
                // (a substituted-out starter): the extension rules reject them.
                const picksBatter = subModal === 'pinch_hitter' || subModal === 'add_batter';
                const excludedIds = new Set(
                  picksBatter
                    ? [
                        ...(activeBattingOrderPlayerIds ?? []),
                        ...(droppedBatterIds ?? []),
                        ...(subModal === 'add_batter' ? lineupExtensionHistoryIds ?? [] : []),
                      ]
                    : [],
                );
                const filteredRoster = roster.filter((p) => !excludedIds.has(p.id));
                if (filteredRoster.length === 0) {
                  return (
                    <Text className="text-gray-500 text-score-sm py-4">
                      {picksBatter && roster.length > 0
                        ? 'Every roster player is already in the order.'
                        : 'No players loaded. Sync the roster first.'}
                    </Text>
                  );
                }
                // Player rows are a list to scan, not a wall of colour — the
                // accent lives on the left edge instead of filling the row.
                const buttonColor =
                  subModal === 'add_batter'
                    ? 'bg-white border border-emerald-300'
                    : 'bg-white border border-sky-300';
                return (
                  <View className="gap-2">
                    {filteredRoster.map((p) => {
                      // Pitch-count badge (pitching change only): total thrown
                      // this game, colored by the league compliance rule.
                      const badge =
                        subModal === 'pitching_change' ? pitcherBadges?.[p.id] : undefined;
                      const showBadge = badge && (badge.count > 0 || badge.level !== 'ok');
                      return (
                        <TouchableOpacity
                          key={p.id}
                          className={`${buttonColor} rounded-xl px-4 py-3 flex-row items-center`}
                          onPress={() => handleSubPick(p.id)}
                        >
                          <Text className="flex-1 text-slate-800 font-semibold text-score-base">
                            {p.jerseyNumber !== undefined ? `#${p.jerseyNumber} ` : ''}
                            {p.name}
                          </Text>
                          {showBadge && (
                            <View
                              className={`px-2 py-0.5 rounded-full ${
                                badge.level === 'over' || badge.level === 'danger'
                                  ? 'bg-red-200'
                                  : badge.level === 'warning'
                                    ? 'bg-amber-200'
                                    : 'bg-slate-100'
                              }`}
                            >
                              <Text
                                className={`text-score-xs font-semibold ${
                                  badge.level === 'over' || badge.level === 'danger'
                                    ? 'text-red-900'
                                    : badge.level === 'warning'
                                      ? 'text-amber-900'
                                      : 'text-slate-600'
                                }`}
                              >
                                {badge.count}p{badge.level === 'over' ? ' • over limit' : badge.level === 'danger' ? ' • at limit' : ''}
                              </Text>
                            </View>
                          )}
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                );
              })()}

              {subModal === 'defensive' && (
                <>
                  <PlayerPickerSection
                    label="Out (leaving the game)"
                    selectedId={defSubOutId}
                    onSelect={setDefSubOutId}
                    roster={roster}
                  />
                  <PlayerPickerSection
                    label="In (entering the game)"
                    selectedId={defSubInId}
                    onSelect={setDefSubInId}
                    roster={roster.filter((r) => r.id !== defSubOutId && !droppedBatterIds?.includes(r.id))}
                  />
                  <PositionPickerSection
                    label="New position (optional)"
                    selectedAbbr={defSubPosition}
                    onSelect={setDefSubPosition}
                    optional
                  />
                </>
              )}

              {subModal === 'position_change' && (
                <>
                  <PlayerPickerSection
                    label="Player"
                    selectedId={defSubOutId}
                    onSelect={setDefSubOutId}
                    roster={roster}
                  />
                  <PositionPickerSection
                    label="New position"
                    selectedAbbr={defSubPosition}
                    onSelect={setDefSubPosition}
                  />
                </>
              )}
            </ScrollView>

            {(subModal === 'defensive' || subModal === 'position_change') && (
              <View className="flex-row gap-3 mt-4">
                <TouchableOpacity
                  className={`flex-1 rounded-xl py-3 items-center ${
                    (subModal === 'defensive' ? defSubOutId && defSubInId : defSubOutId && defSubPosition)
                      ? 'bg-gray-900'
                      : 'bg-gray-300'
                  }`}
                  disabled={
                    subModal === 'defensive'
                      ? !defSubOutId || !defSubInId
                      : !defSubOutId || !defSubPosition
                  }
                  onPress={subModal === 'defensive' ? submitDefensiveSub : submitPositionChange}
                >
                  <Text className="text-slate-800 font-semibold">Record</Text>
                </TouchableOpacity>
              </View>
            )}

            <TouchableOpacity className="mt-3 py-3 items-center" onPress={() => setSubModal(null)}>
              <Text className="text-gray-500 font-semibold">Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </AppModal>

      {/* After an out is entered: was it a sacrifice (fly / bunt) or a regular
       *  out? Shown only when a sacrifice is possible for the kind of out, so
       *  the scorer can upgrade the play after seeing how it unfolded (e.g. a
       *  flyout on which the runner from 3rd scored). */}
      <AppModal
        visible={pendingOutType !== null}
        transparent
        animationType="slide"
        onRequestClose={closeOutModal}
      >
        <View className="flex-1 justify-end bg-black/50">
          <View className="bg-white rounded-t-2xl px-5 pb-8 pt-5">
            {pendingOutType !== null && (() => {
              const pendingSac: SacrificeEligibility = sacEligibilityForOutType(pendingOutType);
              return (
              <>
                <Text className="text-score-lg font-bold text-gray-900 mb-1">
                  {outTypeLabel(pendingOutType)} — sacrifice?
                </Text>
                <Text className="text-score-sm text-gray-500 mb-4">
                  Tag this {outTypeLabel(pendingOutType).toLowerCase()} as a
                  sacrifice fly or bunt, or record it as a regular out.
                </Text>

                <View className="gap-3">
                  <TouchableOpacity
                    className="bg-white border border-slate-300 rounded-xl px-5 py-4"
                    onPress={confirmRegularOut}
                  >
                    <Text className="text-slate-800 font-semibold">Regular out</Text>
                    <Text className="text-slate-500 text-score-xs mt-0.5">
                      Records a normal {outTypeLabel(pendingOutType).toLowerCase()} (counts as an at-bat)
                    </Text>
                  </TouchableOpacity>

                  {pendingSac.sacFly && (
                    <TouchableOpacity
                      className="bg-white border border-slate-300 rounded-xl px-5 py-4"
                      onPress={confirmSacFlyFromOut}
                    >
                      <Text className="text-slate-800 font-semibold">Sacrifice fly</Text>
                      <Text className="text-slate-500 text-score-xs mt-0.5">
                        Runner scored from 3rd on the catch — PA but not an AB
                      </Text>
                    </TouchableOpacity>
                  )}

                  {pendingSac.sacBunt && (
                    <TouchableOpacity
                      className="bg-white border border-slate-300 rounded-xl px-5 py-4"
                      onPress={confirmSacBuntFromOut}
                    >
                      <Text className="text-slate-800 font-semibold">Sacrifice bunt</Text>
                      <Text className="text-slate-500 text-score-xs mt-0.5">
                        Bunt out that intentionally advanced a runner — PA but not an AB
                      </Text>
                    </TouchableOpacity>
                  )}
                </View>

                <TouchableOpacity className="mt-4 py-3 items-center" onPress={closeOutModal}>
                  <Text className="text-gray-500 font-semibold">Cancel</Text>
                </TouchableOpacity>
              </>
              );
            })()}
          </View>
        </View>
      </AppModal>

      {/* "How was it hit?" — every hit, after the field pop-up and before the
       *  runner prompt. Feeds the hard-hit stat, as on the web scorer. */}
      <AppModal
        visible={hitAwaitingTrajectory !== null}
        transparent
        animationType="slide"
        onRequestClose={cancelHitTrajectory}
      >
        <View className="flex-1 justify-end bg-black/50">
          <View className="bg-white rounded-t-2xl px-5 pb-8 pt-5">
            <Text className="text-score-lg font-bold text-gray-900 mb-1">
              {hitName(hitAwaitingTrajectory)}
            </Text>
            <Text className="text-score-sm text-gray-500 mb-4">How was it hit?</Text>

            {hitAwaitingTrajectory !== null && hitAwaitingTrajectory !== HitType.HOME_RUN && (
              <View className="mb-4">
                <HardHitRow {...hardHitControl} />
              </View>
            )}

            <View className="gap-3">
              {HIT_TRAJECTORIES.map(({ label, trajectory }) => (
                <TouchableOpacity
                  key={trajectory}
                  className="bg-white border border-slate-300 rounded-xl px-5 py-4"
                  onPress={() => handleHitTrajectoryPick(trajectory)}
                >
                  <Text className="text-slate-800 font-semibold">{label}</Text>
                </TouchableOpacity>
              ))}
            </View>

            <TouchableOpacity className="mt-4 py-3 items-center" onPress={cancelHitTrajectory}>
              <Text className="text-gray-500 font-semibold">Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </AppModal>

      {/* Fielder's choice: scorer picks which runner was forced out */}
      <AppModal
        visible={showFCModal}
        transparent
        animationType="slide"
        onRequestClose={() => setShowFCModal(false)}
      >
        <View className="flex-1 justify-end bg-black/50">
          <View className="bg-white rounded-t-2xl px-5 pb-8 pt-5">
            <Text className="text-score-lg font-bold text-gray-900 mb-1">
              Fielder's Choice
            </Text>
            <Text className="text-score-sm text-gray-500 mb-4">
              Which runner was retired? Batter reaches first base.
            </Text>

            <View className="gap-3">
              {runnersOnBase.map(({ base, runnerId }) => (
                <TouchableOpacity
                  key={base}
                  className="bg-white border border-slate-300 rounded-xl px-5 py-4"
                  onPress={() => handleFCPick(runnerId, base)}
                >
                  <Text className="text-slate-800 font-semibold">
                    Runner on {baseLabel(base)} retired
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <TouchableOpacity
              className="mt-4 py-3 items-center"
              onPress={() => setShowFCModal(false)}
            >
              <Text className="text-gray-500 font-semibold">Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </AppModal>

      {/* Runner thrown out advancing — records BASERUNNER_OUT for the
       *  picked runner. Use after a play (hit, sac, wild pitch, etc.)
       *  when a runner was thrown out trying to take an extra base. */}
      <AppModal
        visible={showRunnerOutModal}
        transparent
        animationType="slide"
        onRequestClose={() => setShowRunnerOutModal(false)}
      >
        <View className="flex-1 justify-end bg-black/50">
          <View className="bg-white rounded-t-2xl px-5 pb-8 pt-5">
            <Text className="text-score-lg font-bold text-gray-900 mb-1">
              Runner Thrown Out
            </Text>
            <Text className="text-score-sm text-gray-500 mb-4">
              Which runner was thrown out advancing during the play?
            </Text>

            <View className="gap-3">
              {runnersOnBase.map(({ base, runnerId }) => (
                <TouchableOpacity
                  key={base}
                  className="bg-white border border-slate-300 rounded-xl px-5 py-4"
                  onPress={() => handleRunnerOutPick(runnerId, base)}
                >
                  <Text className="text-slate-800 font-semibold">
                    Runner on {baseLabel(base)} thrown out
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <TouchableOpacity
              className="mt-4 py-3 items-center"
              onPress={() => setShowRunnerOutModal(false)}
            >
              <Text className="text-gray-500 font-semibold">Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </AppModal>

      {/* Per-runner outcomes prompt for a single, double, triple, sac fly or
       *  sac bunt with runners on base. Records the play plus any linked
       *  BASERUNNER_OUT / BASERUNNER_ADVANCE events (via relatedEventId) so
       *  the platform shows e.g. "Double (Runner from 2nd held at 3B)". */}
      <AppModal
        visible={pendingRunnerPlay !== null}
        transparent
        animationType="slide"
        onRequestClose={cancelRunnerPlay}
      >
        <View className="flex-1 justify-end bg-black/50">
          <View className="bg-white rounded-t-2xl px-5 pb-8 pt-5">
            <Text className="text-score-lg font-bold text-gray-900 mb-1">
              {playName(pendingRunnerPlay)} — Runner Outcomes
            </Text>
            <Text className="text-score-sm text-gray-500 mb-4">
              For each runner on base, choose what happened. Default is the
              standard advance.
            </Text>

            <ScrollView indicatorStyle="black" className="max-h-96">
              {runnersOnBase.map(({ base, runnerId }) => {
                const choice = runnerOutcomeChoices[base];
                const kind = choice?.kind ?? 'auto';
                // Standard, the one hold (if any), and each base beyond the
                // standard advance — all from hitRunnerOptions. The batter
                // takes a base too, so none of this is simply fromBase + n.
                // Occupancy decides who is forced: an unforced runner may
                // also hold right where he is (stayBase). A runner already
                // marked thrown out forces no one (OBR 5.09(b)(6)) — the same
                // occupancy evaluateHitRunnerOutcomes uses.
                const options = outcomePlay
                  ? playRunnerOptions(
                      base,
                      outcomePlay,
                      runnersOnBase
                        .filter((r) => runnerOutcomeChoices[r.base]?.kind !== 'thrown_out')
                        .map((r) => r.base),
                    )
                  : null;
                const holdBases = [options?.stayBase ?? null, options?.heldBase ?? null].filter(
                  (b): b is 1 | 2 | 3 => b !== null,
                );
                const heldToBase = choice?.kind === 'held' ? choice.toBase : null;
                const advancedToBase = choice?.kind === 'advanced' ? choice.toBase : null;
                return (
                  <View key={base} className="mb-4 border border-gray-200 rounded-xl p-3">
                    <Text className="text-score-sm font-semibold text-gray-700 mb-2">
                      Runner on {baseLabel(base)}
                    </Text>
                    <View className="flex-row flex-wrap gap-2">
                      <TouchableOpacity
                        className={`px-3 py-2 rounded-lg ${kind === 'auto' ? 'bg-slate-700' : 'bg-slate-100'}`}
                        onPress={() => setRunnerChoice(runnerId, base, { kind: 'auto' })}
                      >
                        <Text className={kind === 'auto' ? 'text-white font-semibold' : 'text-gray-700'}>
                          Standard: {!options ? '—' : options.standardBase === 4 ? 'scores' : options.standardBase === base ? 'stays' : finishLabel(options.standardBase)}
                        </Text>
                      </TouchableOpacity>
                      {holdBases.map((toBase) => (
                        <TouchableOpacity
                          key={`held-${toBase}`}
                          className={`px-3 py-2 rounded-lg ${heldToBase === toBase ? 'bg-amber-600' : 'bg-slate-100'}`}
                          onPress={() => setRunnerChoice(runnerId, base, { kind: 'held', toBase })}
                        >
                          <Text className={heldToBase === toBase ? 'text-white font-semibold' : 'text-gray-700'}>
                            Held at {toBase}B
                          </Text>
                        </TouchableOpacity>
                      ))}
                      {options?.advancedBases.map((toBase) => (
                        <TouchableOpacity
                          key={toBase}
                          className={`px-3 py-2 rounded-lg ${advancedToBase === toBase ? 'bg-emerald-700' : 'bg-slate-100'}`}
                          onPress={() => setRunnerChoice(runnerId, base, { kind: 'advanced', toBase })}
                        >
                          <Text className={advancedToBase === toBase ? 'text-white font-semibold' : 'text-gray-700'}>
                            Advance {finishLabel(toBase)}
                          </Text>
                        </TouchableOpacity>
                      ))}
                      <TouchableOpacity
                        className={`px-3 py-2 rounded-lg ${kind === 'thrown_out' ? 'bg-rose-700' : 'bg-slate-100'}`}
                        onPress={() => setRunnerChoice(runnerId, base, { kind: 'thrown_out' })}
                      >
                        <Text className={kind === 'thrown_out' ? 'text-white font-semibold' : 'text-gray-700'}>
                          Thrown out
                        </Text>
                      </TouchableOpacity>
                    </View>
                    {/* On a sac bunt, the base he was put out at decides the
                     *  sacrifice: only an out at his first base of
                     *  advancement voids it (OBR 9.08(a), (c)). */}
                    {choice?.kind === 'thrown_out' && outcomePlay?.kind === 'sac_bunt' ? (
                      <View className="flex-row flex-wrap items-center gap-2 mt-2">
                        <Text className="text-score-sm text-gray-600">Out at</Text>
                        {outAtBases(base).map((atBase) => {
                          const selected = (choice.atBase ?? base + 1) === atBase;
                          return (
                            <TouchableOpacity
                              key={atBase}
                              testID={`out-at-${base}-${atBase}`}
                              className={`px-3 py-2 rounded-lg ${selected ? 'bg-rose-700' : 'bg-slate-100'}`}
                              onPress={() => setRunnerChoice(runnerId, base, { kind: 'thrown_out', atBase })}
                            >
                              <Text className={selected ? 'text-white font-semibold' : 'text-gray-700'}>
                                {atBase === 4 ? 'home' : `${atBase}B`}
                              </Text>
                            </TouchableOpacity>
                          );
                        })}
                      </View>
                    ) : null}
                  </View>
                );
              })}
            </ScrollView>

            {/* A runner out ends the inning while a run crosses: the run
             *  counts only if it scored first (OBR 5.08(a)). */}
            {runnerEvaluation?.timePlayRunners?.map((runnerBase) => {
              const answer = scoredBeforeThirdOut[runnerBase];
              const answerWith = (value: boolean) => () =>
                setScoredBeforeThirdOut((prev) => ({ ...prev, [runnerBase]: value }));
              return (
                <View key={`time-play-${runnerBase}`} className="mt-2">
                  <Text className="text-score-sm font-semibold text-gray-700 mb-1">
                    Run from {baseLabel(runnerBase)}
                  </Text>
                  <View className="flex-row gap-2">
                    <TouchableOpacity
                      testID={`time-play-${runnerBase}-run-first`}
                      className={`flex-1 px-3 py-3 rounded-lg ${answer === true ? 'bg-emerald-700' : 'bg-slate-100'}`}
                      onPress={answerWith(true)}
                    >
                      <Text className={`text-center ${answer === true ? 'text-white font-semibold' : 'text-gray-700'}`}>
                        Scored first
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      testID={`time-play-${runnerBase}-out-first`}
                      className={`flex-1 px-3 py-3 rounded-lg ${answer === false ? 'bg-rose-700' : 'bg-slate-100'}`}
                      onPress={answerWith(false)}
                    >
                      <Text className={`text-center ${answer === false ? 'text-white font-semibold' : 'text-gray-700'}`}>
                        Out came first
                      </Text>
                    </TouchableOpacity>
                  </View>
                </View>
              );
            })}
            {runnerEvaluation?.error ? (
              <Text className="text-score-sm text-rose-700 mt-2">{runnerEvaluation.error}</Text>
            ) : null}
            <TouchableOpacity
              className={`rounded-xl px-5 py-4 mt-2 ${runnerEvaluation?.error ? 'bg-slate-300' : 'bg-slate-800'}`}
              disabled={!!runnerEvaluation?.error}
              onPress={confirmRunnerPlay}
            >
              <Text className="text-white font-semibold text-center">
                Confirm {playName(pendingRunnerPlay)}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              className="mt-2 py-3 items-center"
              onPress={cancelRunnerPlay}
            >
              <Text className="text-gray-500 font-semibold">Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </AppModal>

      <FieldLocationModal
        visible={fieldRequest !== null}
        fielderApplies={fieldRequest?.fielderApplies ?? true}
        play={fieldRequest?.play}
        onRecordPlay={fieldRequest?.onPlay}
        hardHit={fieldRequest?.asksHardHit ? hardHitControl : null}
        onNext={(captured) => continueFromField(captured)}
        onSkip={() => continueFromField(null)}
      />

      <PlaySequenceSheet
        visible={playSheet !== null}
        title={playSheet ? PLAY_SHEET_TITLES[playSheet.play] : ''}
        initialSequence={[]}
        outKindRequired={playSheet?.play === 'out'}
        canRepeatFielder={hasSeveralOuts(playSheet?.play)}
        hardHit={playSheet !== null && playSheet.play !== 'sac_bunt' ? hardHitControl : null}
        suggestionsFor={(firstFielder, kind) =>
          playSheet ? suggestionsForPlay(playSheet.play, firstFielder, kind) : []
        }
        onRecord={({ sequence, outKind }) => {
          const sheet = playSheet;
          setPlaySheet(null);
          sheet?.finish({ battedBall: null, sequence, outKind });
        }}
        onCancel={() => setPlaySheet(null)}
      />

      {/* Keyed per runner so two thrown-out runners on one hit each start fresh.
          On a hit the fielder who fielded the ball is only a guess: Record
          without touching it records no sequence. */}
      <PlaySequenceSheet
        key={`putout-${putoutStep?.fromBase ?? 'none'}`}
        visible={putoutStep !== null}
        title={putoutStep ? `Runner on ${baseLabel(putoutStep.fromBase)} thrown out — who made the play?` : ''}
        initialSequence={putoutStep?.firstFielder != null ? [putoutStep.firstFielder] : []}
        seedIsGuess={putoutStep?.firstFielder != null}
        suggestionsFor={(firstFielder) => {
          if (!putoutStep) return [];
          return putoutStep.play === 'runner_out'
            ? suggestFieldingSequences({ play: 'runner_out', fromBase: putoutStep.fromBase })
            : suggestFieldingSequences({ play: 'runner_thrown_out', fromBase: putoutStep.fromBase, atBase: putoutStep.atBase, firstFielder });
        }}
        onRecord={({ sequence }) => {
          const step = putoutStep;
          setPutoutStep(null);
          step?.finish(sequence);
        }}
        onCancel={() => {
          const step = putoutStep;
          setPutoutStep(null);
          // A Runner Out not yet recorded is dropped; on a hit the scorer already
          // confirmed the play, so it is recorded with no putout order.
          if (step?.play === 'runner_thrown_out') step.finish([]);
        }}
      />
    </View>
  );
}

/**
 * A primary pitch outcome. Deliberately oversized: these are tapped dozens
 * of times a game, often one-handed, outdoors, without looking down for
 * long. Big target and high-contrast fill beat visual restraint here.
 */
/**
 * Tinted surfaces rather than saturated fills: the buttons still read at a
 * glance and keep their semantic colour (safe / strike / neither), but sit
 * quietly next to the rest of the app's white-card UI.
 */
const TONES = {
  ball: { box: 'bg-emerald-50 border-emerald-300', text: 'text-emerald-900' },
  foul: { box: 'bg-amber-50 border-amber-300', text: 'text-amber-900' },
  strike: { box: 'bg-blue-50 border-blue-300', text: 'text-blue-900' },
  inPlay: { box: 'bg-slate-200 border-slate-500', text: 'text-slate-900' },
} as const;

function PrimaryAction({
  label,
  caption,
  tone,
  onPress,
  full,
}: {
  label: string;
  caption?: string;
  tone: keyof typeof TONES;
  onPress: () => void;
  /** Full-width row of its own. Without this the button uses flex-1 to share
   *  a row; as a lone child of the column that would instead make it grow and
   *  shrink vertically, squashing the label out of view. */
  full?: boolean;
}) {
  const { box, text } = TONES[tone];
  return (
    <TouchableOpacity
      className={`${box} border ${full ? 'w-full' : 'flex-1'} rounded-2xl py-4 items-center justify-center`}
      activeOpacity={0.7}
      onPress={onPress}
    >
      <Text className={`${text} text-score-lg font-bold tracking-tight`}>{label}</Text>
      {caption ? (
        <Text className={`${text} opacity-60 text-score-11px mt-0.5`}>{caption}</Text>
      ) : null}
    </TouchableOpacity>
  );
}

/** Opens one of the infrequent-action sheets. Quiet by design. */
function BranchButton({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <TouchableOpacity
      className="flex-1 bg-white border border-slate-300 rounded-xl py-3 items-center"
      onPress={onPress}
    >
      <Text className="text-slate-700 font-semibold text-score-sm">{label}</Text>
    </TouchableOpacity>
  );
}

/** Bottom sheet used by the branch actions. */
function ActionSheet({
  visible,
  title,
  subtitle,
  onClose,
  children,
}: {
  visible: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <AppModal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View className="flex-1 justify-end bg-black/50">
        <View className="bg-white rounded-t-2xl" style={{ maxHeight: '85%' }}>
          <View className="px-5 pt-5 pb-3">
            <Text className="text-score-xl font-bold text-slate-900">{title}</Text>
            {subtitle ? (
              <Text className="text-score-sm text-slate-500 mt-0.5">{subtitle}</Text>
            ) : null}
          </View>
          {/* flexShrink is required — RN defaults it to 0, which would push
              the Close button outside the sheet's maxHeight. */}
          <ScrollView indicatorStyle="black" className="px-5" style={{ flexShrink: 1 }}>
            {children}
          </ScrollView>
          <TouchableOpacity
            className="px-5 pt-3 pb-8 items-center border-t border-slate-200"
            onPress={onClose}
          >
            <Text className="text-slate-500 font-semibold">Close</Text>
          </TouchableOpacity>
        </View>
      </View>
    </AppModal>
  );
}

/** Labelled group inside a sheet. */
function SheetGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View className="mb-5">
      <Text className="text-score-11px font-semibold text-slate-400 uppercase tracking-widest mb-2">
        {label}
      </Text>
      {children}
    </View>
  );
}

/**
 * 3x3 strike zone from the catcher's view. Cells are numbered 1-9 left to
 * right, top to bottom (1 = up-and-in to a RHB, 9 = down-and-away), matching
 * the web scorer's `zoneLocation` encoding so both clients write the same
 * shape. 0 means the pitch missed the zone.
 */
function StrikeZoneGrid({
  selected,
  onSelect,
}: {
  selected: number | null;
  onSelect: (zone: number | null) => void;
}) {
  const rows = [
    [1, 2, 3],
    [4, 5, 6],
    [7, 8, 9],
  ];
  return (
    <View className="flex-row items-start gap-3">
      <View className="border-2 border-gray-400 rounded-md overflow-hidden">
        {rows.map((row) => (
          <View key={row[0]} className="flex-row">
            {row.map((zone) => {
              const isSelected = selected === zone;
              return (
                <TouchableOpacity
                  key={zone}
                  accessibilityLabel={`Strike zone ${zone}`}
                  className={`w-12 h-12 items-center justify-center border border-gray-300 ${
                    isSelected ? 'bg-blue-600' : 'bg-white'
                  }`}
                  onPress={() => onSelect(isSelected ? null : zone)}
                >
                  <Text
                    className={`text-score-xs font-semibold ${
                      isSelected ? 'text-white' : 'text-gray-400'
                    }`}
                  >
                    {zone}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        ))}
      </View>
      <TouchableOpacity
        className={`rounded-lg px-3 py-2 border ${
          selected === 0 ? 'bg-slate-800 border-slate-900' : 'bg-white border-gray-300'
        }`}
        onPress={() => onSelect(selected === 0 ? null : 0)}
      >
        <Text
          className={`text-score-xs font-semibold ${
            selected === 0 ? 'text-white' : 'text-gray-700'
          }`}
        >
          Outside zone
        </Text>
      </TouchableOpacity>
    </View>
  );
}

/** "to 3B" / "home" — where a runner finishes, for the outcome buttons. */
function finishLabel(base: 2 | 3 | 4): string {
  return base === 4 ? 'home' : `to ${base}B`;
}

function hitName(hitType: HitType | null): string {
  if (hitType === HitType.SINGLE) return 'Single';
  if (hitType === HitType.TRIPLE) return 'Triple';
  if (hitType === HitType.HOME_RUN) return 'Home run';
  return 'Double';
}

/** The runner-outcome prompt's play name: the hit, or the sacrifice. */
/** The bases a runner from `fromBase` can be put out at, his first base of advancement first. */
function outAtBases(fromBase: Base): Array<2 | 3 | 4> {
  const bases: Array<2 | 3 | 4> = [];
  for (let b = fromBase + 1; b <= 4; b++) bases.push(b as 2 | 3 | 4);
  return bases;
}

function playName(play: { kind: 'hit'; hitType: HitType } | { kind: 'sac_fly' | 'sac_bunt' } | null): string {
  if (!play) return '';
  if (play.kind !== 'hit') return play.kind === 'sac_fly' ? 'Sac Fly' : 'Sac Bunt';
  return hitName(play.hitType);
}

function baseLabel(base: Base): string {
  switch (base) {
    case 1: return '1st';
    case 2: return '2nd';
    case 3: return '3rd';
  }
}

function outTypeLabel(outType: BattedOutType): string {
  switch (outType) {
    case 'groundout': return 'Groundout';
    case 'flyout':    return 'Flyout';
    case 'lineout':   return 'Lineout';
    case 'popout':    return 'Popout';
    case 'other':     return 'Out';
  }
}

function OutcomeButton({
  label,
  emoji,
  onPress,
  color,
}: {
  label: string;
  emoji: string;
  onPress: () => void;
  color: string;
}) {
  // The caller's colour is kept as a small accent rather than a full fill, so
  // a sheet of a dozen options reads as one calm list instead of a paintbox
  // while each option still keeps its identifying colour.
  return (
    <TouchableOpacity
      className="bg-white border border-slate-300 rounded-xl px-4 py-3 flex-row items-center gap-2.5"
      onPress={onPress}
    >
      <View className={`${color} w-2.5 h-2.5 rounded-full`} />
      <Text className="text-slate-800 font-semibold">{label}</Text>
      <Text className="text-slate-400 text-score-xs">{emoji}</Text>
    </TouchableOpacity>
  );
}

function PlayerPickerSection({
  label,
  selectedId,
  onSelect,
  roster,
}: {
  label: string;
  selectedId: string;
  onSelect: (id: string) => void;
  roster: RosterPlayer[];
}) {
  return (
    <View className="mb-4">
      <Text className="text-score-xs text-gray-400 uppercase tracking-wide mb-1.5">{label}</Text>
      {roster.length === 0 ? (
        <Text className="text-gray-500 text-score-sm py-2">No players available.</Text>
      ) : (
        <View className="flex-row flex-wrap gap-2">
          {roster.map((p) => {
            const selected = p.id === selectedId;
            return (
              <TouchableOpacity
                key={p.id}
                onPress={() => onSelect(p.id)}
                className={`rounded-lg px-3 py-2 border ${
                  selected ? 'bg-brand-700 border-brand-500' : 'bg-white border-gray-300'
                }`}
              >
                <Text className={`text-score-sm font-medium ${selected ? 'text-white' : 'text-gray-700'}`}>
                  {p.jerseyNumber !== undefined ? `#${p.jerseyNumber} ` : ''}
                  {p.name}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      )}
    </View>
  );
}

function PositionPickerSection({
  label,
  selectedAbbr,
  onSelect,
  optional,
}: {
  label: string;
  selectedAbbr: string;
  onSelect: (abbr: string) => void;
  optional?: boolean;
}) {
  const positions = ['P', 'C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF', 'DH'];
  return (
    <View className="mb-4">
      <Text className="text-score-xs text-gray-400 uppercase tracking-wide mb-1.5">{label}</Text>
      <View className="flex-row flex-wrap gap-2">
        {optional && (
          <TouchableOpacity
            onPress={() => onSelect('')}
            className={`rounded-lg px-3 py-2 border ${
              selectedAbbr === '' ? 'bg-gray-700 border-gray-800' : 'bg-white border-gray-300'
            }`}
          >
            <Text className={`text-score-sm font-medium ${selectedAbbr === '' ? 'text-white' : 'text-gray-500'}`}>
              keep
            </Text>
          </TouchableOpacity>
        )}
        {positions.map((p) => {
          const selected = p === selectedAbbr;
          return (
            <TouchableOpacity
              key={p}
              onPress={() => onSelect(p)}
              className={`rounded-lg px-3 py-2 border ${
                selected ? 'bg-brand-700 border-brand-500' : 'bg-white border-gray-300'
              }`}
            >
              <Text className={`text-score-sm font-semibold ${selected ? 'text-white' : 'text-gray-700'}`}>
                {p}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );
}
