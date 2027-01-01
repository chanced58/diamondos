'use client';

import { getLineupExtensionHistory, PITCH_COUNT_REMINDER } from '@baseball/shared';

import type { ComponentProps, JSX } from 'react';
import { useState, useEffect, useRef, useCallback } from 'react';
import { useFormState, useFormStatus } from 'react-dom';
import Link from 'next/link';
import { ScorerLightScope } from './ScorerLightScope';
import {
  FULL_PLAN_TRACKING,
  clampScoringConfig,
  planTrackingNote,
  type PlanTracking,
  type ScoringConfig,
} from './tracking-config';
import { createBrowserClient } from '@/lib/supabase/client';
import {
  applyPitchReverted,
  deriveActiveBattingOrder,
  initialBattingOrderSlots,
  deriveDefensiveLineup,
  deriveGameState,
  EventType,
  FIELDING_POSITION_NUMBERS,
  formatFieldingSequence,
  isBetweenPlateAppearances,
  weAreHome,
  computeLineScore,
  evaluateGameEnd,
  shouldEndHalfForRunCap,
  isDroppedThirdStrikeAllowed,
  ghostRunnerBaseForHalf,
  defaultLeagueScoringSettings,
  doublePlayForcesRunners,
  doublePlayRunnerFields,
  doublePlayRunnerOnThird,
  validateLineupContraction,
  validateBatterSkip,
  SubstitutionType,
  sacrificeEligibility,
  hitRunnerOptions,
  evaluateHitRunnerOutcomes,
  HitType,
  HitTrajectory,
  EMPTY_FIELD_PLAY,
  repeatThrow,
  dropFielder,
  placeBall,
  pressFielder,
  type FieldPlayState,
  type HardHitAnswer,
  type LeagueScoringSettings,
} from '@baseball/shared';
import type { GameEvent } from '@baseball/shared';
import { endGameAction } from '../actions';
import { DefensiveDiamond } from './DefensiveDiamond';
import { BattingOrderPanel, type BattingOrderPlayer } from './BattingOrderPanel';
import { HitLocationPicker } from './HitLocationPicker';
import {
  battedBallExtra,
  fieldControls,
  keepsHardHitAnswer,
  undoFielding,
  withThrowsFrom,
  withoutField,
} from './batted-ball-extra';
import { canRecordPlay } from './can-record';
import { HardHitRow } from '@/components/game/HardHitRow';
import {
  incomingSubstituteRefusal,
  lineupExtensionCandidates,
  substitutionLineupIds,
} from './sub-eligibility';
import { eventSaveErrorMessage } from './save-error-message';

// ── Types ─────────────────────────────────────────────────────────────────────

type GameRow = {
  id: string;
  opponentName: string;
  locationType: string;
  neutralHomeTeam: string | null;
  teamId: string;
};

type LineupEntry = {
  playerId: string;
  battingOrder: number;
  startingPosition: string | null;
  player: {
    id: string | null;
    firstName: string;
    lastName: string;
    // number for our players (integer DB column); string for opponent players (text DB column)
    jerseyNumber: number | string | null;
  };
};

type RosterEntry = {
  id: string;
  firstName: string;
  lastName: string;
  jerseyNumber: number | string | null;
};

// Raw DB row shape — has snake_case columns
type EventRow = Record<string, unknown>;

function mapRowToEvent(row: EventRow): GameEvent {
  return {
    id: row.id as string,
    gameId: row.game_id as string,
    sequenceNumber: row.sequence_number as number,
    eventType: row.event_type as GameEvent['eventType'],
    inning: row.inning as number,
    isTopOfInning: row.is_top_of_inning as boolean,
    payload: (row.payload ?? {}) as GameEvent['payload'],
    occurredAt: row.occurred_at as string,
    createdBy: row.created_by as string,
    deviceId: (row.device_id as string) ?? 'web',
  };
}

/** Postgres unique_violation. */
const UNIQUE_VIOLATION = '23505';

// ── Sub-components ─────────────────────────────────────────────────────────────

function Dot({ filled, color }: { filled: boolean; color: string }) {
  return (
    <span
      className={`inline-block w-3.5 h-3.5 sm:w-4 sm:h-4 rounded-full border-2 ${
        filled ? color : 'border-gray-300 bg-transparent'
      }`}
    />
  );
}

function BaserunnerDiamond({
  runners,
  labels,
}: {
  runners: { first: string | null; second: string | null; third: string | null };
  labels?: { first?: string | null; second?: string | null; third?: string | null };
}) {
  function Base({ occupied, label, className }: { occupied: boolean; label?: string | null; className: string }) {
    return (
      <div className={`absolute w-7 h-7 rotate-45 border-2 overflow-hidden ${occupied ? 'bg-brand-500 border-brand-600' : 'bg-white border-gray-400'} ${className}`}>
        {occupied && label && (
          <span className="absolute inset-0 flex items-center justify-center -rotate-45 text-[7px] font-bold text-white leading-none pointer-events-none">
            {label}
          </span>
        )}
      </div>
    );
  }

  return (
    <div className="relative w-24 h-24 mx-auto">
      <div className="absolute inset-0 flex items-center justify-center">
        <div className="relative w-14 h-14">
          {/* Second base — top */}
          <Base occupied={!!runners.second} label={labels?.second} className="top-0 left-1/2 -translate-x-1/2 -translate-y-1/2" />
          {/* First base — right */}
          <Base occupied={!!runners.first}  label={labels?.first}  className="top-1/2 right-0 translate-x-1/2 -translate-y-1/2" />
          {/* Third base — left */}
          <Base occupied={!!runners.third}  label={labels?.third}  className="top-1/2 left-0 -translate-x-1/2 -translate-y-1/2" />
          {/* Home plate — bottom */}
          <div className="absolute bottom-0 left-1/2 -translate-x-1/2 translate-y-1/2 w-7 h-7 rotate-45 border-2 bg-gray-200 border-gray-400" />
        </div>
      </div>
    </div>
  );
}

const PITCH_TYPE_OPTIONS = [
  { label: 'FB',    value: 'fastball' },
  { label: 'CB',    value: 'curveball' },
  { label: 'SL',    value: 'slider' },
  { label: 'CH',    value: 'changeup' },
  { label: 'Other', value: 'other' },
];

function PitchTypeSelector({
  selected,
  onSelect,
}: {
  selected: string | null;
  onSelect: (type: string | null) => void;
}) {
  return (
    <div>
      <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-2">
        Pitch type
      </p>
      <div className="flex flex-wrap gap-1.5">
        {PITCH_TYPE_OPTIONS.map(({ label, value }) => (
          <button
            key={value}
            onClick={() => onSelect(selected === value ? null : value)}
            className={`px-2.5 py-1 text-xs font-semibold rounded border transition-colors ${
              selected === value
                ? 'bg-brand-600 text-white border-brand-700'
                : 'bg-white text-gray-600 border-gray-300 hover:border-brand-400 hover:text-brand-700'
            }`}
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}

// Strike zone: 5×5 grid (pitcher's view)
// Inner 3×3 (zones 1-9) = strike zone; outer ring (zones 10-25) = ball/miss locations
// Layout:
//   10 | 11 | 12 | 13 | 14   ← above zone
//   15 |  1 |  2 |  3 | 16   ← top of zone
//   17 |  4 |  5 |  6 | 18   ← middle
//   19 |  7 |  8 |  9 | 20   ← bottom of zone
//   21 | 22 | 23 | 24 | 25   ← below zone
const ZONE_MAP = [
  [10, 11, 12, 13, 14],
  [15,  1,  2,  3, 16],
  [17,  4,  5,  6, 18],
  [19,  7,  8,  9, 20],
  [21, 22, 23, 24, 25],
] as const;
const INNER_ZONES = new Set([1, 2, 3, 4, 5, 6, 7, 8, 9]);

function StrikeZoneGrid({
  selected,
  onSelect,
}: {
  selected: number | null;
  onSelect: (zone: number | null) => void;
}) {
  const toggle = (zone: number) => onSelect(selected === zone ? null : zone);
  return (
    <div>
      <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-2">
        Location
      </p>
      <div className="grid grid-cols-5 gap-px bg-gray-300 border border-gray-300 rounded overflow-hidden w-fit">
        {ZONE_MAP.flat().map((zone) => {
          const isInner = INNER_ZONES.has(zone);
          const isSelected = selected === zone;
          return (
            <button
              key={zone}
              onClick={() => toggle(zone)}
              className={`w-8 h-8 text-xs font-bold transition-colors ${
                isSelected
                  ? isInner
                    ? 'bg-brand-500 text-white'
                    : 'bg-amber-400 text-white'
                  : isInner
                    ? 'bg-white text-gray-400 hover:bg-brand-50 hover:text-brand-600'
                    : 'bg-gray-100 text-gray-300 hover:bg-amber-50'
              }`}
            >
              {isInner ? zone : ''}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** The most fielders one out's play order holds here. */
const MAX_FIELDING_PLAY_ORDER = 8;

// ── Batter spray chart (count-filtered) ───────────────────────────────────────
//
// Shows all season hit locations as faded gray dots; dots matching the
// current ball-strike count are highlighted in blue.  Positioned inline,
// next to the StrikeZoneGrid inside the pitch controls card.
//
// SVG coordinate system: home plate at (HX=120, HY=185), field radius R=150.
// Normalized coords: sprayX 0=left, 0.5=center, 1=right; sprayY 0=HP, 1=deep CF.

type SprayPt = { x: number; y: number; balls: number; strikes: number };

function BatterSprayChart({
  allHitPoints,
  currentBalls,
  currentStrikes,
}: {
  allHitPoints: SprayPt[];
  currentBalls: number;
  currentStrikes: number;
}) {
  const HX = 120, HY = 185, R = 150;

  const countMatch = allHitPoints.filter(
    (p) => p.balls === currentBalls && p.strikes === currentStrikes,
  );
  const others = allHitPoints.filter(
    (p) => !(p.balls === currentBalls && p.strikes === currentStrikes),
  );

  return (
    <div className="flex-1 min-w-0">
      <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-2">
        Spray{' '}
        <span className="font-normal normal-case text-gray-300">
          {currentBalls}-{currentStrikes} ({countMatch.length}/{allHitPoints.length})
        </span>
      </p>
      <svg viewBox="0 0 240 200" className="w-full rounded-lg border border-gray-200">
        {/* Sky / foul territory */}
        <rect width="240" height="200" fill="#e0f2fe" />
        {/* Fair territory */}
        <path d="M 120 185 L 14 79 A 150 150 0 0 1 226 79 Z" fill="#bbf7d0" />
        {/* Outfield wall */}
        <path d="M 14 79 A 150 150 0 0 1 226 79" stroke="#374151" strokeWidth="2.5" fill="none" />
        {/* Infield dirt */}
        <circle cx="120" cy="132" r="52" fill="#d4a76a" />
        {/* Diamond grass */}
        <polygon points="120,185 165,140 120,95 75,140" fill="#a3c97c" />
        <polygon points="120,185 165,140 120,95 75,140" fill="none" stroke="#374151" strokeWidth="1" />
        {/* Pitcher's mound */}
        <circle cx="120" cy="131" r="6" fill="#c8956c" stroke="#92644e" strokeWidth="1" />
        {/* Bases */}
        <rect x="159" y="134" width="10" height="10" fill="white" stroke="#374151" strokeWidth="1"
          transform="rotate(45,165,140)" />
        <rect x="114" y="89" width="10" height="10" fill="white" stroke="#374151" strokeWidth="1"
          transform="rotate(45,120,95)" />
        <rect x="69" y="134" width="10" height="10" fill="white" stroke="#374151" strokeWidth="1"
          transform="rotate(45,75,140)" />
        <polygon points="120,195 128,188 125,179 115,179 112,188" fill="white" stroke="#374151" strokeWidth="1" />
        {/* Foul lines */}
        <line x1="120" y1="185" x2="14"  y2="79" stroke="#6b7280" strokeWidth="1" strokeDasharray="5 3" />
        <line x1="120" y1="185" x2="226" y2="79" stroke="#6b7280" strokeWidth="1" strokeDasharray="5 3" />

        {/* All other-count hits (faded gray) */}
        {others.map((p, i) => (
          <circle
            key={i}
            cx={(p.x - 0.5) * R + HX}
            cy={HY - p.y * R}
            r="4"
            fill="#94a3b8"
            opacity="0.35"
          />
        ))}

        {/* Current-count hits (highlighted blue) */}
        {countMatch.map((p, i) => {
          const cx = (p.x - 0.5) * R + HX;
          const cy = HY - p.y * R;
          return (
            <g key={i}>
              <circle cx={cx} cy={cy} r="8" fill="#1d4ed8" opacity="0.18" />
              <circle cx={cx} cy={cy} r="4" fill="#1d4ed8" opacity="0.9" stroke="white" strokeWidth="1.5" />
            </g>
          );
        })}

        {/* No data hint */}
        {allHitPoints.length === 0 && (
          <text x="120" y="120" textAnchor="middle" fontSize="9" fill="#9ca3af" fontFamily="sans-serif">
            No hit data yet
          </text>
        )}
      </svg>

      {/* Mini legend */}
      <div className="flex items-center gap-3 mt-1.5 text-[10px] text-gray-400">
        <span className="flex items-center gap-1">
          <span className="inline-block w-2 h-2 rounded-full bg-blue-600 opacity-80" />
          {currentBalls}-{currentStrikes} count
        </span>
        <span className="flex items-center gap-1">
          {/* The same fixed gray as the dots on the field drawing. */}
          <span className="inline-block w-2 h-2 rounded-full opacity-50" style={{ backgroundColor: '#94a3b8' }} />
          Other counts
        </span>
      </div>
    </div>
  );
}

function EndGameButton() {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className="bg-gray-900 text-white text-sm font-semibold px-4 py-2 rounded-lg hover:bg-gray-700 disabled:opacity-50 transition-colors"
      onClick={(e) => {
        if (!confirm('End the game and record the final score?')) e.preventDefault();
      }}
    >
      {pending ? 'Ending...' : 'End Game'}
    </button>
  );
}

// ── Scoring config ─────────────────────────────────────────────────────────────

const DEFAULT_CONFIG: ScoringConfig = {
  pitchType: true,
  pitchLocation: true,
  sprayChart: true,
};

function ConfigToggle({
  id,
  checked,
  onChange,
  label,
}: {
  id: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
}) {
  return (
    <label htmlFor={id} className="flex items-center justify-between gap-3 cursor-pointer">
      <span className="text-sm text-gray-700">{label}</span>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors focus:outline-none ${
          checked ? 'bg-brand-600' : 'bg-gray-300'
        }`}
      >
        <span
          className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-sm transition-transform ${
            checked ? 'translate-x-4.5' : 'translate-x-0.5'
          }`}
        />
      </button>
    </label>
  );
}

// ── Main Component ─────────────────────────────────────────────────────────────

/** A game event that failed to persist; recordEvent has already rolled it back and shown the save error. */
class EventPersistError extends Error {
  constructor(eventType: string, detail: string) {
    super(`Failed to persist ${eventType}: ${detail}`);
    this.name = 'EventPersistError';
  }
}

/** One runner's choice in the runner-outcomes panel; bases come from hitRunnerOptions. */
type WebRunnerChoice =
  | { kind: 'auto' }
  | { kind: 'held'; toBase: 2 | 3 }
  | { kind: 'advanced'; toBase: 3 | 4 }
  | { kind: 'thrown_out' };

const HIT_TITLE = { single: 'Single', double: 'Double', triple: 'Triple' } as const;

/** The runner-outcomes panel stores its hit as a string literal; the shared rules take the enum. */
function hitTypeOf(hitType: 'single' | 'double' | 'triple'): HitType {
  return hitType === 'single' ? HitType.SINGLE : hitType === 'double' ? HitType.DOUBLE : HitType.TRIPLE;
}

function runnerChoicesFor(
  runners: Array<{ runnerId: string; fromBase: 1 | 2 | 3 }>,
  choices: Record<string, WebRunnerChoice>,
) {
  return runners.map((r) => ({ fromBase: r.fromBase, choice: choices[r.runnerId] ?? { kind: 'auto' as const } }));
}

function ScoringBoardContent({
  game,
  lineup,
  opponentLineup,
  teamRoster,
  opponentRoster,
  initialEvents,
  minNextSequenceNumber,
  currentUserId,
  isCoach,
  isDemo = false,
  backHref,
  seasonSprayPoints,
  scoringConfig: initialScoringConfig,
  planTracking = FULL_PLAN_TRACKING,
  leagueSettings,
}: {
  game: GameRow;
  lineup: LineupEntry[];
  opponentLineup?: LineupEntry[];
  teamRoster?: RosterEntry[];
  opponentRoster?: RosterEntry[];
  initialEvents: EventRow[];
  /** Minimum sequence number for new events — must exceed the global max across
   *  all game events, including those filtered out by a game_reset. Prevents new
   *  events from being assigned a sequence number lower than a reset marker and
   *  thus being silently treated as pre-reset events on next load. */
  minNextSequenceNumber?: number;
  currentUserId: string;
  isCoach: boolean;
  isDemo?: boolean;
  /** Where Back goes; the game page by default (league staff, who can't open it, go to League Games). */
  backHref?: string;
  seasonSprayPoints?: Record<string, SprayPt[]>;
  scoringConfig?: ScoringConfig;
  /** What the game's team plan lets the scorer track; everything by default (the demos). */
  planTracking?: PlanTracking;
  leagueSettings?: LeagueScoringSettings;
}): JSX.Element {
  const settings = leagueSettings ?? defaultLeagueScoringSettings();
  const [localOpponentLineup, setLocalOpponentLineup] = useState<LineupEntry[]>(opponentLineup ?? []);
  const [eventRows, setEventRows] = useState<EventRow[]>(initialEvents);
  const nextSeqNum = useRef(
    Math.max(
      ...initialEvents.map((e) => e.sequence_number as number),
      minNextSequenceNumber != null ? minNextSequenceNumber - 1 : 0,
      1,
    ) + 1,
  );

  // Local scoring config — starts from the game_start event, overridable during the game
  const [localConfig, setLocalConfig] = useState<ScoringConfig>(
    initialScoringConfig ?? DEFAULT_CONFIG,
  );
  // What is actually captured: the plan caps the coach's choice, so a game
  // started before a downgrade (GAME_START says on) tracks only what the plan
  // includes. Identical to localConfig when the plan includes everything.
  const trackingConfig = clampScoringConfig(localConfig, planTracking);
  const [showSettings, setShowSettings] = useState(false);

  // Track in-play state (waiting for hit/out result after pitch lands in play)
  const [inPlayPending, setInPlayPending] = useState(false);
  // The result type chosen (single/double/etc/error) — waiting for trajectory selection
  const [pendingResult, setPendingResult] = useState<string | null>(null);
  // Trajectory captured during error flow (stored until fielder is selected)
  const [pendingTrajectory, setPendingTrajectory] = useState<string | null>(null);
  // Track error fielder selection sub-step (shown after trajectory is picked for errors)
  const [errorPending, setErrorPending] = useState(false);
  // Where the ball went, who first touched it, and the throws of an out
  // (sequence [6, 3] = SS to 1B)
  const [fieldPlay, setFieldPlay] = useState<FieldPlayState>(EMPTY_FIELD_PLAY);
  const fieldingSequence = fieldPlay.sequence;
  const [fieldingSequencePending, setFieldingSequencePending] = useState(false);
  // Stashed result/trajectory for the fielding sequence step (so pendingResult can be cleared)
  const [stashedOutResult, setStashedOutResult] = useState<string | null>(null);
  // Sacrifice follow-up: after the scorer records a plain Out (incl. fielding
  // sequence), they get one more prompt — was this a sacrifice fly or bunt?
  // The fielding sequence already collected for the out is stashed here so
  // the sacrifice path can carry the same context onto its event payload.
  const [sacChoicePending, setSacChoicePending] = useState(false);
  const [stashedSacFieldingSequence, setStashedSacFieldingSequence] = useState<number[]>([]);
  // Out-assignment step for DP/TP: maps each out slot to a player ID
  const [outAssignmentPending, setOutAssignmentPending] = useState(false);
  const [outAssignments, setOutAssignments] = useState<(string | null)[]>([]);
  // A double play leaving a runner on 3rd: whether he scored (null = not answered).
  const [dpThirdScored, setDpThirdScored] = useState<boolean | null>(null);
  // Fielder's choice: waiting for user to identify which runner is called out
  const [fcRunnerOutPending, setFcRunnerOutPending] = useState(false);
  const [fcOutRunnerId, setFcOutRunnerId] = useState<string | null>(null);
  // Pending runner-outcomes panel for a 2B/3B hit with runners on base.
  // Captures the hit params at the moment of in-play resolution so the
  // panel can confirm or cancel without re-deriving anything. The
  // `pitch_thrown` event has already been recorded by handleInPlay before
  // this state is set, so no pitch metadata is captured here.
  const [pendingHitRunnerOutcomes, setPendingHitRunnerOutcomes] = useState<
    | {
        hitType: 'single' | 'double' | 'triple';
        trajectory: string;
        battedBall: Record<string, unknown>;
        batterId: string | undefined;
        pitcherId: string | undefined;
        runners: Array<{ runnerId: string; fromBase: 1 | 2 | 3 }>;
        choices: Record<string, WebRunnerChoice>;
      }
    | null
  >(null);
  // Whether the panel's choices can all be true on one play — a choice for one
  // runner can make another's impossible, which no per-runner option list shows.
  const runnerOutcomesError = pendingHitRunnerOutcomes
    ? evaluateHitRunnerOutcomes(
        hitTypeOf(pendingHitRunnerOutcomes.hitType),
        runnerChoicesFor(pendingHitRunnerOutcomes.runners, pendingHitRunnerOutcomes.choices),
      ).error
    : null;
  // Track pitching change UI
  const [showPitchingChange, setShowPitchingChange] = useState(false);
  // Pending baserunner advance — waiting for reason selection
  const [pendingAdvance, setPendingAdvance] = useState<{
    runnerId: string;
    fromBase: 1 | 2 | 3;
    toBase: 2 | 3 | 4;
  } | null>(null);
  const [advanceErrorBy, setAdvanceErrorBy] = useState<number | null>(null);
  const [advancePendingReason, setAdvancePendingReason] = useState<string | null>(null);
  // Caught-stealing / pickoff fielding sequence state
  const [pendingCSPickoff, setPendingCSPickoff] = useState<{
    type: 'cs' | 'pickoff';
    runnerId: string;
    base: 1 | 2 | 3;
  } | null>(null);
  const [csPickoffFieldingSeq, setCsPickoffFieldingSeq] = useState<number[]>([]);
  // Rundown panel state
  const [showRundown, setShowRundown] = useState(false);
  const [rundownRunnerId, setRundownRunnerId] = useState('');
  const [rundownThrowSeq, setRundownThrowSeq] = useState<number[]>([]);
  const [rundownOutcome, setRundownOutcome] = useState<'out' | 'safe' | null>(null);
  const [rundownSafeBase, setRundownSafeBase] = useState<1 | 2 | 3 | null>(null);
  // Substitution panel state
  const [showSubstitution, setShowSubstitution] = useState(false);
  const [subTeam, setSubTeam] = useState<'us' | 'opponent'>('us');
  const [subType, setSubType] = useState<'pinch_hitter' | 'pinch_runner' | 'defensive' | 'position_change' | null>(null);
  const [subOutPlayerId, setSubOutPlayerId] = useState('');
  const [subInPlayerId, setSubInPlayerId] = useState('');
  const [subRunnerBase, setSubRunnerBase] = useState<1 | 2 | 3 | null>(null);
  const [subNewPosition, setSubNewPosition] = useState('');
  const [lineupAdjustmentSide, setLineupAdjustmentSide] = useState<'us' | 'opponent'>('us');
  const [newLineupBatterId, setNewLineupBatterId] = useState('');
  const [lineupSlotToRemove, setLineupSlotToRemove] = useState('');
  // Per-pitch annotations (optional, cleared after each pitch is recorded)
  const [pitchType, setPitchType] = useState<string | null>(null);
  const [zoneLocation, setZoneLocation] = useState<number | null>(null);
  const [hardHit, setHardHit] = useState<HardHitAnswer>(null);
  // Annotations a play records: none the team's plan lacks, even if a value
  // was picked before the plan changed (never pitch type/location without
  // `pitch_type_location`, never a location or its first fielder without
  // `spray_charts`).
  const recordedPitchType = planTracking.pitchTypeLocation ? pitchType : null;
  const recordedZoneLocation = planTracking.pitchTypeLocation ? zoneLocation : null;
  const recordedFieldPlay = planTracking.sprayCharts
    ? fieldPlay
    : withoutField(fieldPlay);
  // End game form error
  const [endGameError, endGameFormAction] = useFormState(endGameAction, null);
  // Shown when a game event fails to persist to Supabase
  const [saveError, setSaveError] = useState<string | null>(null);
  // Spray chart overlay toggle
  const [showSprayChart, setShowSprayChart] = useState(false);
  // WP / PB modifier toggles — applied to the next pitch recorded
  const [wildPitchPending, setWildPitchPending] = useState(false);
  const [passedBallPending, setPassedBallPending] = useState(false);

  // Dropped third strike modal — opened either by manual button tap or
  // automatically when a 3rd strike is recorded with D3K eligibility.
  const [showD3KModal, setShowD3KModal] = useState(false);

  // Jersey number prompt state for opponent batters without a jersey number
  const [jerseyOverrides, setJerseyOverrides] = useState<Record<string, string>>({});
  const [jerseyPromptValue, setJerseyPromptValue] = useState('');
  const [jerseyPromptDismissed, setJerseyPromptDismissed] = useState<Set<string>>(new Set());
  const [jerseySaveError, setJerseySaveError] = useState<string | null>(null);

  // Inline batter assignment state (for assigning roster players to lineup slots during scoring)
  const [assignBatterPlayerId, setAssignBatterPlayerId] = useState('');
  const [assignBatterPosition, setAssignBatterPosition] = useState('');
  const [skippedSlots, setSkippedSlots] = useState<Set<number>>(new Set());
  const [assignBatterError, setAssignBatterError] = useState<string | null>(null);

  const saveJerseyNumber = async (playerId: string, value: string) => {
    setJerseySaveError(null);
    if (!isDemo) {
      const supabase = createBrowserClient();
      const { error } = await supabase
        .from('opponent_players')
        .update({ jersey_number: value })
        .eq('id', playerId);
      if (error) {
        setJerseySaveError(`Failed to save jersey #: ${error.message}`);
        return;
      }
    }
    setJerseyOverrides((prev) => ({ ...prev, [playerId]: value }));
    setJerseyPromptValue('');
  };

  const ASSIGN_POSITION_TO_DB: Record<string, string> = {
    P: 'pitcher', C: 'catcher', '1B': 'first_base', '2B': 'second_base',
    '3B': 'third_base', SS: 'shortstop', LF: 'left_field', CF: 'center_field',
    RF: 'right_field', DH: 'designated_hitter',
  };

  const ASSIGN_POSITIONS = ['P', 'C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF', 'DH'] as const;

  const assignBatter = async (playerId: string, battingOrder: number, position: string) => {
    setAssignBatterError(null);
    if (!isDemo) {
      const supabase = createBrowserClient();
      const dbPosition = position ? (ASSIGN_POSITION_TO_DB[position] ?? null) : null;
      const { error } = await supabase
        .from('opponent_game_lineups')
        .upsert(
          {
            game_id: game.id,
            opponent_player_id: playerId,
            batting_order: battingOrder,
            starting_position: dbPosition as 'pitcher' | 'catcher' | 'first_base' | 'second_base' | 'third_base' | 'shortstop' | 'left_field' | 'center_field' | 'right_field' | 'designated_hitter' | null,
            is_starter: true,
          },
          { onConflict: 'game_id,opponent_player_id' },
        );
      if (error) {
        setAssignBatterError(`Failed to assign batter: ${error.message}`);
        return;
      }
    }
    const rosterPlayer = (opponentRoster ?? []).find((r) => r.id === playerId);
    setLocalOpponentLineup((prev) => {
      const existing = prev.findIndex((l) => l.playerId === playerId);
      const entry: LineupEntry = {
        playerId,
        battingOrder,
        startingPosition: position || null,
        player: {
          id: playerId,
          firstName: rosterPlayer?.firstName ?? 'Unknown',
          lastName: rosterPlayer?.lastName ?? 'Player',
          jerseyNumber: rosterPlayer?.jerseyNumber ?? null,
        },
      };
      if (existing >= 0) {
        const next = [...prev];
        next[existing] = entry;
        return next;
      }
      return [...prev, entry];
    });
    setAssignBatterPlayerId('');
    setAssignBatterPosition('');
  };

  function resetAnnotations() {
    setPitchType(null);
    setZoneLocation(null);
    setFieldPlay(EMPTY_FIELD_PLAY);
    setHardHit(null);
    setErrorPending(false);
    setPendingResult(null);
    setPendingTrajectory(null);
    setFieldingSequencePending(false);
    setStashedOutResult(null);
    setSacChoicePending(false);
    setStashedSacFieldingSequence([]);
    setWildPitchPending(false);
    setPassedBallPending(false);
    setOutAssignmentPending(false);
    setOutAssignments([]);
    setDpThirdScored(null);
    setFcRunnerOutPending(false);
    setFcOutRunnerId(null);
  }

  // Apply undo/correction markers, keeping the append-only log intact:
  //   - PITCH_REVERTED reverts the list back to a sequence number (web undo).
  //   - EVENT_VOIDED removes the referenced event (mobile undo). Handled here
  //     too so this line-score path stays consistent with deriveGameState,
  //     which void-filters internally — a game scored on mobile (which emits
  //     event_voided) and viewed here would otherwise show voided plays in the
  //     line score while the derived score/runners excluded them.
  const effectiveEventRows: EventRow[] = (() => {
    const lastResetIndex = eventRows.map((row) => row.event_type).lastIndexOf('game_reset');
    const currentSession = lastResetIndex < 0 ? eventRows : eventRows.slice(lastResetIndex + 1);
    return applyPitchReverted(currentSession as unknown as Record<string, unknown>[]) as unknown as EventRow[];
  })();

  // Derive game state from events
  const events = effectiveEventRows.map(mapRowToEvent);
  const gameState = deriveGameState(game.id, events, game.teamId);

  // League-rule advisories: line-score by inning is used to evaluate mercy /
  // run-cap / regulation-complete conditions. These surface as banners; the
  // coach still confirms game/half-inning end via the existing buttons.
  const lineScoreForRules = computeLineScore(effectiveEventRows as unknown as Record<string, unknown>[]);
  const gameEndDecision = evaluateGameEnd(
    settings,
    lineScoreForRules,
    gameState.inning,
    gameState.isTopOfInning,
    gameState.outs,
  );
  const runCapReached = shouldEndHalfForRunCap(
    settings,
    lineScoreForRules,
    gameState.inning,
    gameState.isTopOfInning,
  );
  const ghostRunnerBase = ghostRunnerBaseForHalf(
    settings,
    gameState.inning,
    gameState.outs,
    gameState.runnersOnBase,
  );

  // OBR 9.08 — see sacrificeEligibility in @baseball/shared. Kept in shared so
  // the mobile scorer enforces exactly the same rule. Once the out's trajectory
  // is picked it narrows the post-out prompt (no sac fly on a grounder, no sac
  // bunt on a fly); before that, an unknown trajectory does not disqualify.
  const pendingHitTrajectory = (Object.values(HitTrajectory) as string[]).includes(pendingTrajectory ?? '')
    ? (pendingTrajectory as HitTrajectory)
    : undefined;
  const sacEligibility = sacrificeEligibility(
    {
      outs: gameState.outs,
      runnersOnBase: gameState.runnersOnBase,
    },
    pendingHitTrajectory,
  );
  const sacFlyEligible = sacEligibility.sacFly;
  const sacBuntEligible = sacEligibility.sacBunt;
  const anySacEligible = sacFlyEligible || sacBuntEligible;

  // Sorted starters for batting order cycling. Upper bound matches the DB
  // check constraint (1–30) — "everyone bats" lineups go beyond 9.
  const starters = initialBattingOrderSlots(lineup
    .filter((l) => l.battingOrder >= 1 && l.battingOrder <= 30), eventRows.map(mapRowToEvent))
    .sort((a, b) => a.battingOrder - b.battingOrder);

  // Is the opponent currently batting?
  // Home team bats in bottom (isTopOfInning = false); away team bats in top (true).
  const isHome = weAreHome(game.locationType, game.neutralHomeTeam);
  const isOpponentBatting =
    isHome ? gameState.isTopOfInning : !gameState.isTopOfInning;

  // Opponent starters sorted by batting order
  const opponentStarters = initialBattingOrderSlots(localOpponentLineup
    .filter((l) => l.battingOrder >= 1 && l.battingOrder <= 30), eventRows.map(mapRowToEvent), { forOpponent: true })
    .sort((a, b) => a.battingOrder - b.battingOrder);

  // Apply substitution events to produce effective lineups so pinch hitters
  // (and other subs) are reflected in the batter display.
  function applySubstitutions(
    base: LineupEntry[],
    roster: RosterEntry[] | undefined,
    forOpponent: boolean,
  ): LineupEntry[] {
    const result = base.map((s) => ({ ...s, player: { ...s.player } }));
    for (const row of effectiveEventRows) {
      if ((row.event_type as string) !== 'substitution') continue;
      const p = (row.payload ?? {}) as Record<string, unknown>;
      if (Boolean(p.isOpponentSubstitution) !== forOpponent) continue;
      const outId = p.outPlayerId as string | undefined;
      const inId  = p.inPlayerId  as string;
      const battingOrderPosition = p.battingOrderPosition as number | undefined;

      // Position change: same player, just update their defensive position
      if (p.substitutionType === 'position_change') {
        const idx = result.findIndex((s) => s.playerId === outId);
        if (idx === -1) continue;
        result[idx] = {
          ...result[idx],
          startingPosition: (p.newPosition as string | null) ?? result[idx].startingPosition,
        };
        continue;
      }

      // A courtesy runner only runs; the player he ran for keeps the slot.
      if (p.substitutionType === SubstitutionType.COURTESY_RUNNER) continue;

      if (p.substitutionType === SubstitutionType.LINEUP_CONTRACTION) {
        const position = Number(p.removedBattingOrderPosition ?? p.battingOrderPosition);
        const idx = result.findIndex((slot) => slot.battingOrder === position && (!outId || slot.playerId === outId));
        if (idx >= 0) result.splice(idx, 1);
        continue;
      }

      const rosterEntry = (roster ?? []).find((r) => r.id === inId);
      const fielderName = rosterEntry
        ? { id: inId, firstName: rosterEntry.firstName, lastName: rosterEntry.lastName, jerseyNumber: rosterEntry.jerseyNumber }
        : { id: inId, firstName: 'Sub', lastName: 'Player', jerseyNumber: null };

      // Lineup extension: no outPlayerId and a battingOrderPosition past the
      // current end means we're adding a batter to the order (10th, 11th, …).
      // Append a new entry so rotation walks the new slot.
      if (!outId && typeof battingOrderPosition === 'number') {
        if (!result.some((s) => s.battingOrder === battingOrderPosition)) {
          result.push({
            playerId: inId,
            battingOrder: battingOrderPosition,
            startingPosition: (p.newPosition as string | null) ?? null,
            player: fielderName,
          });
          result.sort((a, b) => a.battingOrder - b.battingOrder);
        }
        continue;
      }

      const idx = result.findIndex((s) => s.playerId === outId);
      if (idx === -1) continue;

      result[idx] = {
        ...result[idx],
        playerId: inId,
        player: fielderName,
      };
    }
    return result;
  }

  const effectiveStarters         = applySubstitutions(starters,         teamRoster,     false);
  const effectiveOpponentStarters = applySubstitutions(opponentStarters, opponentRoster, true);
  const activeTeamOrder = deriveActiveBattingOrder(
    starters.map(({ playerId, battingOrder }) => ({ playerId, battingOrder })),
    events,
    { batsOnTop: !isHome },
  );
  const activeOpponentOrder = deriveActiveBattingOrder(
    opponentStarters.map(({ playerId, battingOrder }) => ({ playerId, battingOrder })),
    events,
    { batsOnTop: isHome, forOpponent: true },
  );
  const currentBatter = effectiveStarters.find((slot) => slot.playerId === activeTeamOrder.nextBatterId);
  const currentOpponentBatter = effectiveOpponentStarters.find((slot) => slot.playerId === activeOpponentOrder.nextBatterId) ?? null;
  const expectedOpponentSlot = activeOpponentOrder.nextBattingOrderPosition ?? 1;

  // The substitution panel's side: who is in the game (subs folded in, so a
  // pinch hitter who entered counts and the player he replaced doesn't) and
  // who was dropped. Recomputed every render, so another scorer's sub arriving
  // over Realtime makes a player picked earlier ineligible.
  const subLineupIds = substitutionLineupIds(
    subTeam === 'opponent' ? effectiveOpponentStarters : effectiveStarters,
    subTeam === 'opponent'
      ? []
      : lineup.filter((l) => !(l.battingOrder >= 1 && l.battingOrder <= 30)).map((l) => l.playerId),
  );
  const subDroppedIds = (subTeam === 'opponent' ? activeOpponentOrder : activeTeamOrder).droppedPlayerIds;
  const subInRefusal = subInPlayerId
    ? incomingSubstituteRefusal(subInPlayerId, subLineupIds, subDroppedIds)
    : null;

  const isBetweenPAs = isBetweenPlateAppearances(events);
  const adjustmentSlots = lineupAdjustmentSide === 'us' ? effectiveStarters : effectiveOpponentStarters;
  const adjustmentRoster = lineupAdjustmentSide === 'us' ? (teamRoster ?? []) : (opponentRoster ?? []);
  const adjustmentIsOpponent = lineupAdjustmentSide === 'opponent';
  const adjustmentActivePlayerIds = new Set(adjustmentSlots.map((slot) => slot.playerId));
  const adjustmentHistory = getLineupExtensionHistory(
    adjustmentIsOpponent ? opponentStarters : starters,
    eventRows.map(mapRowToEvent),
    { forOpponent: adjustmentIsOpponent },
  );
  const adjustmentHistoricalPlayerIds = adjustmentHistory.playerIds;
  const adjustmentMaxOrder = adjustmentHistory.maxRecordedPosition;
  const nextExtensionOrder = adjustmentMaxOrder + 1;
  const canExtendSelectedLineup =
    !isDemo &&
    settings.lineup.allowMidGameExtension &&
    isBetweenPAs &&
    adjustmentSlots.length < settings.lineup.maxBatters &&
    nextExtensionOrder <= 30;
  const extensionCandidates = lineupExtensionCandidates(adjustmentRoster, {
    activeIds: adjustmentActivePlayerIds,
    historicalIds: adjustmentHistoricalPlayerIds,
    droppedIds: (adjustmentIsOpponent ? activeOpponentOrder : activeTeamOrder).droppedPlayerIds,
  });

  const removeSelection = lineupSlotToRemove.split(':');
  const selectedRemovalPosition = removeSelection.length === 2 && removeSelection[0] === lineupAdjustmentSide
    ? Number(removeSelection[1])
    : null;
  const selectedRemovalSlot = selectedRemovalPosition === null
    ? undefined
    : adjustmentSlots.find((slot) => slot.battingOrder === selectedRemovalPosition);
  const selectedRemovalError = selectedRemovalSlot
    ? adjustmentSlots.length <= 1
      ? 'At least one batter must remain in the lineup.'
      : validateLineupContraction({
          slot: selectedRemovalSlot,
          settings,
          runnersOnBase: Object.values(gameState.runnersOnBase).filter((id): id is string => id !== null),
          betweenPlateAppearances: isBetweenPAs,
        })
    : 'Choose an active batting slot.';

  // The batting side's turn: a batter, or an empty spot a drop left behind.
  const battingSideOrder = isOpponentBatting ? activeOpponentOrder : activeTeamOrder;
  const battingSideSlots = isOpponentBatting ? effectiveOpponentStarters : effectiveStarters;
  const dueVacancyIndex =
    gameState.outs < 3 && !gameState.isFinal ? battingSideOrder.dueVacancyIndex : null;
  const vacancyDue = dueVacancyIndex !== null;
  // The empty spot's place in the order: after the last active batter.
  const dueVacancySpot = dueVacancyIndex === null ? null : battingSideOrder.slots.length + dueVacancyIndex + 1;
  const dueBattingSlot = battingSideSlots.find((slot) => slot.playerId === battingSideOrder.nextBatterId) ?? null;
  const skipError = validateBatterSkip({
    betweenPlateAppearances: isBetweenPAs,
    outs: gameState.outs,
    hasDueTurn: !!dueBattingSlot,
  });

  // Record the current opponent PA without a named batter (per-PA only).
  function skipOpponentSlot() {
    setSkippedSlots((prev) => new Set(prev).add(expectedOpponentSlot));
    setAssignBatterPlayerId('');
    setAssignBatterPosition('');
    setAssignBatterError(null);
  }

  // Clear a pick a live update made invalid (another scorer subbed or dropped
  // that player), so the picker shows it unselected and Record stays off.
  const newLineupBatterStale =
    newLineupBatterId !== '' && !extensionCandidates.some((player) => player.id === newLineupBatterId);
  useEffect(() => {
    if (subInRefusal) setSubInPlayerId('');
  }, [subInRefusal]);
  useEffect(() => {
    if (newLineupBatterStale) setNewLineupBatterId('');
  }, [newLineupBatterStale]);
  // Clear skipped-slot dismissals when the active slot changes (skip is per-PA only)
  useEffect(() => {
    setSkippedSlots(new Set());
  }, [expectedOpponentSlot]);

  // The batter currently at the plate (our player or opponent)
  const activeBatter = isOpponentBatting ? currentOpponentBatter : currentBatter;
  const activeBatterId = activeBatter?.playerId ?? null;

  // Derive the current pitcher for each side from the lineup + pitching change events.
  // This is independent of gameState.currentPitcherId which goes stale after inning changes
  // (it only updates when the first pitch of the new half-inning is thrown).
  function derivePitcher(
    baseLineup: LineupEntry[],
    roster: RosterEntry[] | undefined,
    forOpponent: boolean,
  ): { playerId: string; player: LineupEntry['player'] } | null {
    // The starter GAME_START recorded wins, as on mobile (ourPitcherId,
    // currentOpponentPitcherId): the mobile start wizard picks their starter
    // without touching their lineup, which may still mark someone else P.
    // The lineup's P stands in for a game whose GAME_START names none.
    const startPayload = (effectiveEventRows.find((row) => row.event_type === 'game_start')?.payload ?? {}) as Record<string, unknown>;
    const sideIsHome = forOpponent ? !isHome : isHome;
    const starterId = startPayload[sideIsHome ? 'homeLineupPitcherId' : 'awayLineupPitcherId'];
    const startingEntry = baseLineup.find((l) => l.startingPosition === 'P');
    let pitcher: { playerId: string; player: LineupEntry['player'] } | null =
      typeof starterId === 'string' && starterId.length > 0
        ? { playerId: starterId, player: resolvePitcherName(starterId, baseLineup, roster) }
        : startingEntry
          ? { playerId: startingEntry.playerId, player: { ...startingEntry.player } }
          : null;
    for (const row of effectiveEventRows) {
      if ((row.event_type as string) !== 'pitching_change') continue;
      const p = (row.payload ?? {}) as Record<string, unknown>;
      if (Boolean(p.isOpponentChange) !== forOpponent) continue;
      const newId = p.newPitcherId as string;
      if (!newId) continue;
      pitcher = { playerId: newId, player: resolvePitcherName(newId, baseLineup, roster) };
    }
    return pitcher;
  }

  function resolvePitcherName(
    pitcherId: string,
    baseLineup: LineupEntry[],
    roster: RosterEntry[] | undefined,
  ): LineupEntry['player'] {
    const rosterEntry = (roster ?? []).find((r) => r.id === pitcherId);
    if (rosterEntry) {
      return { id: pitcherId, firstName: rosterEntry.firstName, lastName: rosterEntry.lastName, jerseyNumber: rosterEntry.jerseyNumber };
    }
    const lineupEntry = baseLineup.find((l) => l.playerId === pitcherId);
    return lineupEntry ? { ...lineupEntry.player } : { id: pitcherId, firstName: '', lastName: '?', jerseyNumber: null };
  }

  // When opponent is batting → our team pitches; when our team is batting → opponent pitches.
  const currentTeamPitcher     = derivePitcher(lineup,              teamRoster,     false);
  const currentOpponentPitcher = derivePitcher(localOpponentLineup, opponentRoster, true);
  const activePitcher    = isOpponentBatting ? currentTeamPitcher : currentOpponentPitcher;
  const activePitcherId  = activePitcher?.playerId ?? null;

  // When an active batter or pitcher cannot be resolved (empty lineup slot,
  // missing opponent lineup, mid-substitution state), recording a PA-closing
  // event would emit batterId/pitcherId as undefined — the stats aggregators
  // then silently drop the event with no attribution and no recovery path.
  // Gate the PA-closing handlers on both sides being resolved, and surface a
  // banner so the scorer fixes the lineup before logging new events.
  //
  // The opponent side may be unattributed when the opponent is untracked
  // (games started on mobile usually are), so a coach can take such a game
  // over here — see canRecordPlay.
  // An empty spot that is due must be settled (automatic out or passed)
  // before anyone bats.
  const canRecord = !vacancyDue && canRecordPlay({
    isOpponentBatting,
    activeBatterId,
    activePitcherId,
    opponentTracked: effectiveOpponentStarters.length > 0,
    opponentSlotSkipped: skippedSlots.has(expectedOpponentSlot),
  });

  // Count pitches thrown by the active pitcher from effectiveEventRows directly, so the
  // count is correct even before the first pitch of a new half-inning.
  const activePitcherPitchCount = activePitcherId
    ? effectiveEventRows.filter((row) => {
        if ((row.event_type as string) !== 'pitch_thrown') return false;
        const p = (row.payload ?? {}) as Record<string, unknown>;
        return p.pitcherId === activePitcherId || p.opponentPitcherId === activePitcherId;
      }).length
    : 0;

  // Hit spray points with count-at-contact — season history + current game.
  // We replay the current game's events to track the ball-strike count at the
  // moment each ball was put in play, then tag those hits with (balls, strikes).
  const tendencyHitPointsWithCount: SprayPt[] = (() => {
    if (isOpponentBatting || !currentBatter) return [];

    // Replay current game events to derive count at contact for each hit
    const currentGameHits: SprayPt[] = [];
    let balls = 0, strikes = 0;
    let prevBatterId: string | null = null;
    let contactCount: { balls: number; strikes: number } | null = null;

    for (const row of effectiveEventRows) {
      const etype = row.event_type as string;
      const p = (row.payload ?? {}) as Record<string, unknown>;

      if (etype === 'pitch_thrown') {
        const bid = p.batterId as string;
        if (bid !== prevBatterId) {
          balls = 0; strikes = 0; prevBatterId = bid; contactCount = null;
        }
        const outcome = p.outcome as string;
        if (outcome === 'in_play') {
          contactCount = { balls, strikes };
        } else if (outcome === 'ball' || outcome === 'intentional_ball') {
          if (balls < 3) balls++;
        } else if (
          outcome === 'called_strike' || outcome === 'swinging_strike' || outcome === 'foul_tip'
        ) {
          if (strikes < 2) strikes++;
        } else if (outcome === 'foul') {
          if (strikes < 2) strikes++;
        }
      } else if (etype === 'hit') {
        if (p.batterId === currentBatter.playerId && p.sprayX != null && contactCount) {
          currentGameHits.push({
            x: p.sprayX as number,
            y: (p.sprayY ?? 0) as number,
            balls: contactCount.balls,
            strikes: contactCount.strikes,
          });
        }
        balls = 0; strikes = 0; prevBatterId = null; contactCount = null;
      } else if (
        ['walk', 'strikeout', 'out', 'hit_by_pitch', 'sacrifice_fly',
          'sacrifice_bunt', 'field_error', 'double_play', 'inning_change'].includes(etype)
      ) {
        balls = 0; strikes = 0; prevBatterId = null; contactCount = null;
      }
    }

    // Merge season history (server-side) with current game hits
    const history: SprayPt[] = seasonSprayPoints?.[currentBatter.playerId] ?? [];
    return [...history, ...currentGameHits];
  })();

  // Resolve jersey number with overrides from the in-game prompt
  const resolveJersey = (playerId: string, original: number | string | null): number | string | null => {
    return jerseyOverrides[playerId] ?? original;
  };

  const battingTeamName = isOpponentBatting ? game.opponentName : 'Us';
  const battingOrderPlayers: BattingOrderPlayer[] = (
    isOpponentBatting ? effectiveOpponentStarters : effectiveStarters
  ).map((entry) => ({
    playerId: entry.playerId,
    battingOrder: entry.battingOrder,
    name: [entry.player.firstName, entry.player.lastName].filter(Boolean).join(' ') || 'Unknown player',
    jerseyNumber: resolveJersey(entry.playerId, entry.player.jerseyNumber),
    position: entry.startingPosition,
  }));

  // Player name lookup (searches both lineups)
  const playerName = (playerId: string | null) => {
    if (!playerId) return '—';
    const entry = [...lineup, ...localOpponentLineup].find((l) => l.playerId === playerId);
    if (!entry) return '—';
    const jersey = resolveJersey(playerId, entry.player.jerseyNumber);
    return `${entry.player.lastName} #${jersey ?? '—'}`;
  };

  // Jersey-number label for the baserunner diamond (short form: "#7")
  const runnerJerseyLabel = (playerId: string | null): string | null => {
    if (!playerId) return null;
    const entry = [...lineup, ...localOpponentLineup].find((l) => l.playerId === playerId);
    const jersey = resolveJersey(playerId, entry?.player.jerseyNumber ?? null);
    return jersey != null ? `#${jersey}` : null;
  };

  const getRunnerLabel = (playerId: string): string => {
    const entry = [...lineup, ...localOpponentLineup].find((l) => l.playerId === playerId);
    if (!entry) return 'Unknown';
    const jersey = resolveJersey(playerId, entry.player.jerseyNumber);
    const num = jersey != null ? ` #${jersey}` : '';
    return `${entry.player.lastName}${num}`;
  };

  const runnerLabels = {
    first:  runnerJerseyLabel(gameState.runnersOnBase.first),
    second: runnerJerseyLabel(gameState.runnersOnBase.second),
    third:  runnerJerseyLabel(gameState.runnersOnBase.third),
  };

  // ── Realtime subscription (skipped in demo mode) ─────────────────────────
  useEffect(() => {
    if (isDemo) return;
    const supabase = createBrowserClient();
    const channel = supabase
      .channel(`game:${game.id}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'game_events',
          filter: `game_id=eq.${game.id}`,
        },
        (payload) => {
          // Another scorer (e.g. the phone this game was started on) may still
          // be writing; keep our next sequence number above theirs so the
          // unique (game_id, sequence_number) constraint doesn't reject ours.
          const incomingSeq = payload.new.sequence_number as number;
          if (incomingSeq >= nextSeqNum.current) nextSeqNum.current = incomingSeq + 1;
          setEventRows((prev) => {
            if (prev.some((e) => e.id === payload.new.id)) return prev;
            return [...prev, payload.new].sort(
              (a, b) => (a.sequence_number as number) - (b.sequence_number as number),
            );
          });
        },
      )
      .subscribe();

    return () => { supabase.removeChannel(channel); };
  }, [game.id, isDemo]);

  // ── Event recording ──────────────────────────────────────────────────────
  const recordEvent = useCallback(
    async (eventType: string, payload: Record<string, unknown>): Promise<string> => {
      const seq = nextSeqNum.current++;
      const newRow: EventRow = {
        id: crypto.randomUUID(),
        game_id: game.id,
        sequence_number: seq,
        event_type: eventType,
        inning: gameState.inning,
        is_top_of_inning: gameState.isTopOfInning,
        payload,
        occurred_at: new Date().toISOString(),
        created_by: currentUserId,
        device_id: 'web',
      };

      // Optimistically add the event to local state immediately so the UI
      // reflects the new count/outcome without waiting for Realtime round-trip.
      // The Realtime subscription deduplicates by id, so the echoed insert is a no-op.
      setEventRows((prev) => [...prev, newRow]);

      if (isDemo) return newRow.id as string;

      const supabase = createBrowserClient();
      const persistRow = async () => (await supabase.from('game_events').upsert(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        newRow as any,
        { onConflict: 'id', ignoreDuplicates: true },
      )).error;
      let upsertError = await persistRow();
      // Another scorer (e.g. the phone this game was started on) took this
      // sequence number before its insert reached us over Realtime. Duplicate
      // ids are ignored above, so a unique violation here is the
      // (game_id, sequence_number) constraint: move past the server's highest
      // number and retry, keeping the optimistic row in step.
      for (let attempt = 0; upsertError?.code === UNIQUE_VIOLATION && attempt < 3; attempt++) {
        const { data: latest } = await supabase
          .from('game_events')
          .select('sequence_number')
          .eq('game_id', game.id)
          .order('sequence_number', { ascending: false })
          .limit(1)
          .maybeSingle();
        const retrySeq = Math.max(nextSeqNum.current, ((latest?.sequence_number as number | undefined) ?? 0) + 1);
        nextSeqNum.current = retrySeq + 1;
        newRow.sequence_number = retrySeq;
        setEventRows((prev) => prev
          .map((row) => (row.id === newRow.id ? { ...newRow } : row))
          .sort((a, b) => (a.sequence_number as number) - (b.sequence_number as number)));
        upsertError = await persistRow();
      }
      if (upsertError) {
        console.error('[ScoringBoard] Failed to persist event:', eventType, upsertError);
        // Roll back the optimistic insert so local state matches what is actually persisted.
        setEventRows((prev) => prev.filter((r) => r.id !== newRow.id));
        setSaveError(eventSaveErrorMessage(upsertError));
        // Throw rather than return the rolled-back id. Plays are multi-event —
        // a pitch then its result, a hit then its linked runner outcomes and
        // runs — and callers chain on this; returning the id let them append
        // events referencing a row that was never saved. Throwing stops every
        // chain, including indirect ones (a pitch that auto-completes a walk),
        // at the write that failed.
        throw new EventPersistError(eventType, upsertError.message);
      }
      return newRow.id as string;
    },
    [game.id, gameState.inning, gameState.isTopOfInning, currentUserId, isDemo],
  );

  // ── Demo reset ────────────────────────────────────────────────────────────
  function handleReset() {
    setEventRows(initialEvents);
    nextSeqNum.current = Math.max(...initialEvents.map((e) => e.sequence_number as number), 1) + 1;
    setInPlayPending(false);
    setShowPitchingChange(false);
    resetAnnotations();
    setPendingResult(null);
    setPendingTrajectory(null);
  }

  // ── Ball in play ──────────────────────────────────────────────────────────

  /** The throws the scorer left (none after a Skip), or a fresh start from the first fielder. */
  function startThrows(throws?: readonly number[]) {
    setFieldPlay(withThrowsFrom(recordedFieldPlay, throws));
  }

  // "Skip" records no fielders, so the first fielder isn't credited either.
  function skipThrows() {
    setFieldPlay((play) => ({ ...play, sequence: [] }));
  }

  // ── Pitch handlers ────────────────────────────────────────────────────────

  async function handlePitch(outcome: string) {
    if (!canRecord) return;
    const batterId = activeBatterId ?? undefined;
    const pitcherId = activePitcherId ?? undefined;

    if (outcome === 'in_play') {
      // A play whose save failed leaves its answer and throws behind. A failed
      // plain out resumes past the Hard Hit Ball row and keeps them; any other
      // is back at the result buttons with only the ball and its first fielder.
      const resumesPastResult = keepsHardHitAnswer({ fieldingSequencePending, sacChoicePending });
      if (!resumesPastResult) setHardHit(null);
      startThrows(resumesPastResult ? fieldingSequence : undefined);
      setInPlayPending(true);
      return;
    }

    const extra: Record<string, unknown> = {};
    if (recordedPitchType) extra.pitchType = recordedPitchType;
    if (recordedZoneLocation !== null) extra.zoneLocation = recordedZoneLocation;
    if (wildPitchPending) extra.isWildPitch = true;
    if (passedBallPending) extra.isPassedBall = true;

    await recordEvent('pitch_thrown', { pitcherId, batterId, outcome, ...extra });
    resetAnnotations();

    // Walk via 4th ball
    if (outcome === 'ball' && gameState.balls + 1 >= 4) {
      await handleWalk();
    }
    // Strikeout via swinging/called strike on 2-strike count.
    // When D3K is eligible (first base empty or two outs per OBR 5.05(a)(2)),
    // open the dropped-third-strike modal so the scorer picks the outcome.
    // Otherwise the batter is out regardless of catch — auto-emit STRIKEOUT.
    if ((outcome === 'swinging_strike' || outcome === 'called_strike' || outcome === 'foul_tip') &&
        gameState.strikes + 1 >= 3) {
      if (droppedThirdStrikeEligible) {
        setShowD3KModal(true);
      } else {
        await handleStrikeout();
      }
    }
  }

  async function handleInPlay(
    result: string,
    trajectory: string,
    sequence?: number[],
    assignments?: (string | null)[],
    runnerFromThirdScored?: boolean,
  ) {
    if (!canRecord) return;
    setInPlayPending(false);
    setOutAssignmentPending(false);
    setPendingResult(null);
    const batterId = activeBatterId ?? undefined;
    const pitcherId = activePitcherId ?? undefined;

    // Capture annotation values before resetting
    const pitchExtra: Record<string, unknown> = {};
    if (recordedPitchType) pitchExtra.pitchType = recordedPitchType;
    if (recordedZoneLocation !== null) pitchExtra.zoneLocation = recordedZoneLocation;
    if (wildPitchPending) pitchExtra.isWildPitch = true;
    if (passedBallPending) pitchExtra.isPassedBall = true;

    const battedBall = battedBallExtra({ play: recordedFieldPlay, hardHit, result });

    await recordEvent('pitch_thrown', { pitcherId, batterId, outcome: 'in_play', ...pitchExtra });
    resetAnnotations();

    const seqExtra: Record<string, unknown> = sequence && sequence.length > 0
      ? { fieldingSequence: sequence }
      : {};
    const assignExtra: Record<string, unknown> = assignments && assignments.some(Boolean)
      ? { outAssignments: assignments }
      : {};

    // Derive `runnerOutBase` from the out assignments — it's the base of the
    // first retired baserunner (not the batter). The reducer + stats modules
    // all read `runnerOutBase` to clear the forced runner from base state
    // (OBR 5.09(b), 9.11): game-state.ts, batting-stats.ts,
    // opponent-batting-stats.ts, pitching-stats.ts. Keeping `outAssignments`
    // alongside preserves the richer web-only payload for future use.
    const runnerOutBase: 1 | 2 | 3 | undefined = (() => {
      if (!assignments) return undefined;
      for (const playerId of assignments) {
        if (!playerId || playerId === batterId) continue;
        if (playerId === gameState.runnersOnBase.first) return 1;
        if (playerId === gameState.runnersOnBase.second) return 2;
        if (playerId === gameState.runnersOnBase.third) return 3;
      }
      return undefined;
    })();
    const runnerOutExtra: Record<string, unknown> =
      runnerOutBase !== undefined ? { runnerOutBase } : {};

    if (result === 'out' || result === 'field_choice') {
      const outTypeMap: Record<string, string> = {
        ground_ball: 'groundout',
        line_drive:  'lineout',
        fly_ball:    'flyout',
      };
      const outType = outTypeMap[trajectory] ?? 'other';
      await recordEvent('out', { batterId, pitcherId, outType, trajectory, ...battedBall, ...seqExtra });
    } else if (result === 'double_play') {
      // The double play carries everything replay needs, in one write: a
      // ground ball moves the other forced runners up (6-4-3 with runners on
      // 1st and 2nd: the runner from 2nd takes 3rd), and a runner left on 3rd
      // scores only when the scorer said so, credited with his own state and
      // no RBI (OBR 9.04(b)(1)). Assignments retiring two runners (the batter
      // safe) don't fit that model and keep the plain replay.
      const retiredRunners = (assignments ?? []).filter((playerId) => playerId && playerId !== batterId).length;
      const runnerFields = retiredRunners > 1
        ? runnerOutExtra
        : doublePlayRunnerFields(
            gameState.runnersOnBase,
            runnerOutBase,
            doublePlayForcesRunners(trajectory),
            runnerFromThirdScored,
          );
      await recordEvent('double_play', { batterId, pitcherId, trajectory, ...battedBall, ...seqExtra, ...assignExtra, ...runnerOutExtra, ...runnerFields });
    } else if (result === 'triple_play') {
      await recordEvent('triple_play', { batterId, pitcherId, trajectory, ...battedBall, ...seqExtra, ...assignExtra, ...runnerOutExtra });
    } else {
      // 1B/2B/3B with runners on base: open the per-runner outcomes panel so
      // the scorer can mark any runner as held short, advancing beyond the
      // standard base, or thrown out advancing. The HIT and any linked BASERUNNER_* events are emitted
      // together by confirmHitWithRunnerOutcomes.
      const runners: Array<{ runnerId: string; fromBase: 1 | 2 | 3 }> = [];
      if (gameState.runnersOnBase.first)  runners.push({ runnerId: gameState.runnersOnBase.first,  fromBase: 1 });
      if (gameState.runnersOnBase.second) runners.push({ runnerId: gameState.runnersOnBase.second, fromBase: 2 });
      if (gameState.runnersOnBase.third)  runners.push({ runnerId: gameState.runnersOnBase.third,  fromBase: 3 });
      if ((result === 'single' || result === 'double' || result === 'triple') && runners.length > 0) {
        const choices: Record<string, WebRunnerChoice> = {};
        for (const r of runners) choices[r.runnerId] = { kind: 'auto' };
        setPendingHitRunnerOutcomes({
          hitType: result,
          trajectory,
          battedBall,
          batterId,
          pitcherId,
          runners,
          choices,
        });
        return;
      }
      // Omit rbis so batting-stats / maxpreps-export auto-derive RBI from
      // runners scoring on the hit (OBR 9.04). An explicit 0 here would
      // suppress derivation and zero out the RBI column for every hit.
      await recordEvent('hit', { batterId, pitcherId, hitType: result, trajectory, ...battedBall });
    }
  }

  async function confirmHitWithRunnerOutcomes() {
    const ctx = pendingHitRunnerOutcomes;
    if (!ctx) return;
    setPendingHitRunnerOutcomes(null);
    const { hitType, trajectory, battedBall, batterId, pitcherId, runners, choices } = ctx;
    const evaluation = evaluateHitRunnerOutcomes(hitTypeOf(hitType), runnerChoicesFor(runners, choices));
    if (evaluation.error) return;
    // RBI on a hit is derived from runners the HIT itself scores, and runners
    // with a linked outcome are excluded — so a runner who scores by advancing
    // beyond the standard base would drive in nothing. Make the count explicit
    // only then; otherwise keep rbis omitted so derivation stays untouched.
    const anyAdvancedHome = runners.some((r) => {
      const c = choices[r.runnerId];
      return c?.kind === 'advanced' && c.toBase === 4;
    });
    const hitId = await recordEvent('hit', {
      batterId, pitcherId, hitType, trajectory, ...battedBall,
      ...(anyAdvancedHome ? { rbis: evaluation.rbis } : {}),
    });
    for (const r of runners) {
      const choice = choices[r.runnerId];
      if (!choice || choice.kind === 'auto') continue;
      if (choice.kind === 'thrown_out') {
        await recordEvent('baserunner_out', {
          runnerId: r.runnerId,
          fromBase: r.fromBase,
          pitcherId,
          relatedEventId: hitId,
          reason: 'on_play',
        });
      } else {
        // Held (short of the standard advance) or advanced (beyond it): a
        // linked BASERUNNER_ADVANCE to the runner's real base either way.
        await recordEvent('baserunner_advance', {
          runnerId: r.runnerId,
          fromBase: r.fromBase,
          toBase: choice.toBase,
          reason: 'on_play',
          relatedEventId: hitId,
        });
        // An advance to home never credits the run — the SCORE does, as for a
        // steal of home. The RBI already rode on the HIT. Linked to the hit so
        // voiding the hit also voids the run.
        if (choice.kind === 'advanced' && choice.toBase === 4) {
          await recordEvent('score', { scoringPlayerId: r.runnerId, rbis: 0, relatedEventId: hitId });
        }
      }
    }
  }

  function cancelHitWithRunnerOutcomes() {
    setPendingHitRunnerOutcomes(null);
  }

  function setRunnerOutcomeChoice(runnerId: string, choice: WebRunnerChoice) {
    setPendingHitRunnerOutcomes((prev) =>
      prev ? { ...prev, choices: { ...prev.choices, [runnerId]: choice } } : prev,
    );
  }

  // Sacrifice fly / sacrifice bunt path that funnels through the in-play Out
  // flow — the scorer recorded a plain out (with a trajectory + fielding
  // sequence already chosen) and then upgraded it to a sacrifice on the
  // follow-up prompt. We keep the same prologue as handleInPlay (record the
  // in-play pitch, capture spray + sequence context) and emit a sacrifice_fly
  // / sacrifice_bunt event instead of an `out` event. Stats and game-state
  // engines already handle these event types per OBR 9.08(a)/(b).
  async function handleInPlaySacrifice(
    sacrificeType: 'sacrifice_fly' | 'sacrifice_bunt',
    trajectory: string,
    sequence?: number[],
  ) {
    if (!canRecord) return;
    setInPlayPending(false);
    setSacChoicePending(false);
    setPendingResult(null);
    setStashedOutResult(null);
    setStashedSacFieldingSequence([]);
    const batterId = activeBatterId ?? undefined;
    const pitcherId = activePitcherId ?? undefined;

    const pitchExtra: Record<string, unknown> = {};
    if (recordedPitchType) pitchExtra.pitchType = recordedPitchType;
    if (recordedZoneLocation !== null) pitchExtra.zoneLocation = recordedZoneLocation;
    if (wildPitchPending) pitchExtra.isWildPitch = true;
    if (passedBallPending) pitchExtra.isPassedBall = true;

    const battedBall = battedBallExtra({ play: recordedFieldPlay, hardHit, result: sacrificeType });

    await recordEvent('pitch_thrown', { pitcherId, batterId, outcome: 'in_play', ...pitchExtra });
    resetAnnotations();

    const seqExtra: Record<string, unknown> = sequence && sequence.length > 0
      ? { fieldingSequence: sequence }
      : {};

    await recordEvent(sacrificeType, {
      batterId,
      pitcherId,
      trajectory,
      ...battedBall,
      ...seqExtra,
    });
  }

  // Fielder's choice: the identified runner is called out, batter reaches 1st,
  // and deriveGameState's HIT(single) case naturally advances remaining runners
  // and scores any runner who was on third.
  async function handleFielderChoice(outRunnerId: string | null) {
    setInPlayPending(false);
    setFcRunnerOutPending(false);
    const batterId = activeBatterId ?? undefined;
    const pitcherId = activePitcherId ?? undefined;

    const pitchExtra: Record<string, unknown> = {};
    if (recordedPitchType) pitchExtra.pitchType = recordedPitchType;
    if (recordedZoneLocation !== null) pitchExtra.zoneLocation = recordedZoneLocation;
    if (wildPitchPending) pitchExtra.isWildPitch = true;
    if (passedBallPending) pitchExtra.isPassedBall = true;

    const battedBall = battedBallExtra({ play: recordedFieldPlay, hardHit, result: 'field_choice' });
    const seqExtra: Record<string, unknown> = fieldingSequence.length > 0
      ? { fieldingSequence: [...fieldingSequence] }
      : {};
    const trajectory = pendingTrajectory ?? 'ground_ball';

    await recordEvent('pitch_thrown', { pitcherId, batterId, outcome: 'in_play', ...pitchExtra });
    resetAnnotations();

    if (outRunnerId) {
      await recordEvent('baserunner_out', { runnerId: outRunnerId, pitcherId, ...seqExtra });
    }
    // Always emit the HIT so the batter's PA is credited and the lineup
    // advances — even when the BASERUNNER_OUT above was the 3rd out.
    // deriveGameState's HIT handler guards runner advancement and run
    // scoring behind `state.outs < OUTS_PER_INNING`, so no runners move
    // after the inning is over. fieldersChoice:true makes the stats
    // modules skip the hit increment — FC is a PA + AB but not a hit.
    await recordEvent('hit', { batterId, pitcherId, hitType: 'single', trajectory, fieldersChoice: true, ...battedBall });
  }

  async function handleError(errorBy: number) {
    setInPlayPending(false);
    setErrorPending(false);
    const batterId = activeBatterId ?? undefined;
    const pitcherId = activePitcherId ?? undefined;

    const pitchExtra: Record<string, unknown> = {};
    if (recordedPitchType) pitchExtra.pitchType = recordedPitchType;
    if (recordedZoneLocation !== null) pitchExtra.zoneLocation = recordedZoneLocation;
    if (wildPitchPending) pitchExtra.isWildPitch = true;
    if (passedBallPending) pitchExtra.isPassedBall = true;

    const battedBall = battedBallExtra({ play: recordedFieldPlay, hardHit, result: 'error' });

    // Capture trajectory before resetAnnotations clears it
    const trajectory = pendingTrajectory;

    await recordEvent('pitch_thrown', { pitcherId, batterId, outcome: 'in_play', ...pitchExtra });
    resetAnnotations();
    // OBR 9.12 — `errorBy` is the numeric fielder position (1–9);
    // fielding-stats.ts reads `payload.errorBy` to charge the error.
    await recordEvent('field_error', {
      batterId, pitcherId, errorBy,
      ...(trajectory ? { trajectory } : {}),
      ...battedBall,
    });
  }

  async function handleWalk() {
    if (!canRecord) return;
    const batterId = activeBatterId ?? undefined;
    const pitcherId = activePitcherId ?? undefined;
    await recordEvent('walk', { batterId, pitcherId });
  }

  async function handleStrikeout() {
    if (!canRecord) return;
    const batterId = activeBatterId ?? undefined;
    const pitcherId = activePitcherId ?? undefined;
    await recordEvent('strikeout', { batterId, pitcherId, outType: 'strikeout' });
  }

  // Eligibility per OBR 5.05(a)(2): the batter may become a runner on an uncaught
  // third strike only when first base is unoccupied OR there are two outs. Some
  // youth leagues disable the rule entirely (settings.rules.droppedThirdStrike).
  const droppedThirdStrikeEligible =
    isDroppedThirdStrikeAllowed(settings) &&
    (gameState.outs === 2 || !gameState.runnersOnBase.first);

  async function handleDroppedThirdStrike(details: {
    outcome: 'thrown_out' | 'reached_on_error' | 'reached_wild_pitch';
    fieldingSequence?: number[];
    errorBy?: number;
    isWildPitch?: boolean;
  }) {
    setShowD3KModal(false);
    if (!canRecord) return;
    const batterId = activeBatterId ?? undefined;
    const pitcherId = activePitcherId ?? undefined;
    await recordEvent('dropped_third_strike', {
      batterId,
      pitcherId,
      outcome: details.outcome,
      fieldingSequence: details.fieldingSequence,
      errorBy: details.errorBy,
      isWildPitch: details.isWildPitch,
    });
  }

  async function handleHBP() {
    if (!canRecord) return;
    const batterId = activeBatterId ?? undefined;
    const pitcherId = activePitcherId ?? undefined;
    const extra: Record<string, unknown> = {};
    if (recordedPitchType) extra.pitchType = recordedPitchType;
    if (recordedZoneLocation !== null) extra.zoneLocation = recordedZoneLocation;
    await recordEvent('pitch_thrown', { pitcherId, batterId, outcome: 'hit_by_pitch', ...extra });
    resetAnnotations();
    await recordEvent('hit_by_pitch', { batterId, pitcherId });
  }


  // ── Baserunner handlers ───────────────────────────────────────────────────

  async function handleStolenBase(runnerId: string, fromBase: 1 | 2 | 3) {
    const toBase = (fromBase + 1) as 2 | 3 | 4;
    await recordEvent('stolen_base', { runnerId, fromBase, toBase });
    if (toBase === 4) {
      // OBR 9.07(d): a stolen base never earns the batter an RBI.
      await recordEvent('score', { scoringPlayerId: runnerId, rbis: 0 });
    }
  }

  function handleCaughtStealingClick(runnerId: string, fromBase: 1 | 2 | 3) {
    setPendingAdvance(null);
    setAdvanceErrorBy(null);
    setAdvancePendingReason(null);
    setPendingCSPickoff({ type: 'cs', runnerId, base: fromBase });
    setCsPickoffFieldingSeq([]);
  }

  async function handleCaughtStealingConfirm() {
    if (!pendingCSPickoff || pendingCSPickoff.type !== 'cs') return;
    const { runnerId, base: fromBase } = pendingCSPickoff;
    const toBase = (fromBase + 1) as 2 | 3 | 4;
    const payload: Record<string, unknown> = { runnerId, fromBase, toBase };
    if (csPickoffFieldingSeq.length > 0) payload.fieldingSequence = csPickoffFieldingSeq;
    await recordEvent('caught_stealing', payload);
    setPendingCSPickoff(null);
    setCsPickoffFieldingSeq([]);
  }

  function handlePickoffOutClick(runnerId: string, base: 1 | 2 | 3) {
    setPendingAdvance(null);
    setAdvanceErrorBy(null);
    setAdvancePendingReason(null);
    setPendingCSPickoff({ type: 'pickoff', runnerId, base });
    setCsPickoffFieldingSeq([]);
  }

  async function handlePickoffOutConfirm() {
    if (!pendingCSPickoff || pendingCSPickoff.type !== 'pickoff') return;
    const { runnerId, base } = pendingCSPickoff;
    const payload: Record<string, unknown> = {
      runnerId,
      base,
      outcome: 'out',
      pitcherId: activePitcherId ?? undefined,
    };
    if (csPickoffFieldingSeq.length > 0) payload.fieldingSequence = csPickoffFieldingSeq;
    await recordEvent('pickoff_attempt', payload);
    setPendingCSPickoff(null);
    setCsPickoffFieldingSeq([]);
  }

  async function handlePickoffSafe(runnerId: string, base: 1 | 2 | 3) {
    await recordEvent('pickoff_attempt', {
      runnerId,
      base,
      outcome: 'safe',
      pitcherId: activePitcherId ?? undefined,
    });
  }

  // Runner thrown out advancing during a play (e.g., on a hit, sac fly,
  // wild pitch). Distinct from caught stealing (which implies a steal
  // attempt independent of the batter) and pickoff (off-base when the
  // pitcher held the ball). game-state.ts treats BASERUNNER_OUT as a
  // single out and removes the runner; stats engines count the out
  // without crediting CS to the catcher.
  // No `canRecord` guard — baserunner-only handlers (StolenBase,
  // CaughtStealing, Pickoff, RunnerAdvance) don't require an active
  // batter, only an active runner, which is enforced by the per-runner
  // button rendering.
  async function handleBaserunnerOutAdvancing(runnerId: string, fromBase: 1 | 2 | 3) {
    const pitcherId = activePitcherId ?? undefined;
    setPendingAdvance(null);
    setAdvanceErrorBy(null);
    setAdvancePendingReason(null);
    await recordEvent('baserunner_out', { runnerId, fromBase, pitcherId });
  }

  function handleAdvanceClick(runnerId: string, fromBase: 1 | 2 | 3, toBase: 2 | 3 | 4) {
    setPendingCSPickoff(null);
    setCsPickoffFieldingSeq([]);
    setPendingAdvance({ runnerId, fromBase, toBase });
    setAdvanceErrorBy(null);
    setAdvancePendingReason(null);
  }

  async function handleRunnerAdvance(runnerId: string, fromBase: 1 | 2 | 3, toBase: 2 | 3 | 4, reason?: string, errorBy?: number | null, relatedEventId?: string | null) {
    const payload: Record<string, unknown> = { runnerId, fromBase, toBase };
    if (reason) payload.reason = reason;
    if (errorBy != null) payload.errorBy = errorBy;
    if (relatedEventId) payload.relatedEventId = relatedEventId;
    await recordEvent('baserunner_advance', payload);
    if (toBase === 4) {
      // OBR 9.04(b)(1): no RBI when a runner scores on a wild pitch, passed
      // ball, balk, or error. The BASERUNNER_ADVANCE path is used for those
      // reasons; RBI-eligible runs go through the HIT / SAC / walk-forced
      // handlers which derive RBI at the PA-closing event.
      await recordEvent('score', { scoringPlayerId: runnerId, rbis: 0 });
    }
    setPendingAdvance(null);
    setAdvanceErrorBy(null);
    setAdvancePendingReason(null);
  }

  async function handleBalk() {
    const balkPitcherId = activePitcherId ?? undefined;
    await recordEvent('balk', { pitcherId: balkPitcherId });
    // Runs scored on balks are not RBIs per official scoring rules
    const thirdRunner = gameState.runnersOnBase.third;
    if (thirdRunner) {
      await recordEvent('score', { scoringPlayerId: thirdRunner, rbis: 0 });
    }
  }

  async function handleRundown() {
    if (!rundownRunnerId || !rundownOutcome) return;
    if (rundownOutcome === 'safe' && !rundownSafeBase) return;
    const startBase = (
      gameState.runnersOnBase.first  === rundownRunnerId ? 1 :
      gameState.runnersOnBase.second === rundownRunnerId ? 2 :
      gameState.runnersOnBase.third  === rundownRunnerId ? 3 :
      null
    );
    if (!startBase) return;
    await recordEvent('rundown', {
      runnerId: rundownRunnerId,
      startBase,
      outcome: rundownOutcome,
      safeAtBase: rundownOutcome === 'safe' ? rundownSafeBase : undefined,
      throwSequence: rundownThrowSeq,
    });
    setShowRundown(false);
    setRundownRunnerId('');
    setRundownThrowSeq([]);
    setRundownOutcome(null);
    setRundownSafeBase(null);
  }

  async function handleSubstitution() {
    if (!subOutPlayerId || !subType) return;
    // Position change: inPlayerId === outPlayerId (same player, new position)
    if (subType === 'position_change' && !subNewPosition) return;
    if (subType !== 'position_change' && !subInPlayerId) return;
    const isOpponent = subTeam === 'opponent';
    const effectiveInId = subType === 'position_change' ? subOutPlayerId : subInPlayerId;
    // Check the incoming player against the lineup as it is now: another
    // scorer may have put him in the game, or dropped him, since he was picked.
    if (subType !== 'position_change' && incomingSubstituteRefusal(effectiveInId, subLineupIds, subDroppedIds)) {
      setSubInPlayerId('');
      return;
    }
    const payload: Record<string, unknown> = {
      inPlayerId: effectiveInId,
      outPlayerId: subOutPlayerId,
      substitutionType: subType,
      isOpponentSubstitution: isOpponent,
    };
    if (subType === 'pinch_runner' && subRunnerBase != null) payload.runnerBase = subRunnerBase;
    if ((subType === 'defensive' || subType === 'position_change') && subNewPosition) payload.newPosition = subNewPosition;
    await recordEvent('substitution', payload);
    setShowSubstitution(false);
    setSubType(null);
    setSubOutPlayerId('');
    setSubInPlayerId('');
    setSubRunnerBase(null);
    setSubNewPosition('');
  }

  async function handleExtendLineup() {
    if (!newLineupBatterId || !canExtendSelectedLineup) return;
    if (!extensionCandidates.some((player) => player.id === newLineupBatterId)) {
      setNewLineupBatterId('');
      return;
    }
    await recordEvent(EventType.SUBSTITUTION, {
      inPlayerId: newLineupBatterId,
      substitutionType: SubstitutionType.LINEUP_EXTENSION,
      battingOrderPosition: nextExtensionOrder,
      isOpponentSubstitution: adjustmentIsOpponent,
    });
    setNewLineupBatterId('');
  }

  async function handleContractLineup() {
    if (!selectedRemovalSlot || selectedRemovalError) return;
    await recordEvent(EventType.SUBSTITUTION, {
      substitutionType: SubstitutionType.LINEUP_CONTRACTION,
      outPlayerId: selectedRemovalSlot.playerId,
      battingOrderPosition: selectedRemovalSlot.battingOrder,
      removedBattingOrderPosition: selectedRemovalSlot.battingOrder,
      isOpponentSubstitution: adjustmentIsOpponent,
    });
    setLineupSlotToRemove('');
  }

  async function handleSkipBatter() {
    // An in-play result being entered belongs to the batter now due.
    if (!dueBattingSlot || skipError || inPlayPending) return;
    await recordEvent(EventType.BATTER_SKIPPED, {
      skippedPlayerId: dueBattingSlot.playerId,
      battingOrderPosition: dueBattingSlot.battingOrder,
    });
  }

  /** The due empty spot: accept the automatic out, or pass it. */
  async function handleEmptySpot(acceptOut: boolean) {
    if (dueVacancyIndex === null || !isBetweenPAs) return;
    if (!acceptOut) {
      await recordEvent(EventType.BATTER_SKIPPED, { vacancyIndex: dueVacancyIndex });
      return;
    }
    await recordEvent(EventType.AUTOMATIC_OUT, {
      vacancyIndex: dueVacancyIndex,
      // The fielding side's pitcher: ours while the opponent bats.
      ...(activePitcherId
        ? isOpponentBatting ? { pitcherId: activePitcherId } : { opponentPitcherId: activePitcherId }
        : {}),
      fieldingSequence: [2],
    });
  }

  // ── Undo (pitch revert) ───────────────────────────────────────────────────
  // Find the last pitch_thrown in the effective event list (reverts already applied).
  const lastPitchRow = [...effectiveEventRows].reverse().find(
    (r) => (r.event_type as string) === 'pitch_thrown',
  );
  // A skip or an automatic out recorded after the last pitch is undone on its
  // own, by voiding it, so the pitch and its result before it stay.
  const lastEffectiveRow = effectiveEventRows[effectiveEventRows.length - 1];
  const lastTurnRow =
    lastEffectiveRow &&
    (lastEffectiveRow.event_type === EventType.AUTOMATIC_OUT ||
      lastEffectiveRow.event_type === EventType.BATTER_SKIPPED)
      ? lastEffectiveRow
      : null;
  const canUndo = !!lastPitchRow || !!lastTurnRow;
  const lastPitchOutcome = lastPitchRow
    ? ((lastPitchRow.payload as Record<string, unknown>)?.outcome as string | undefined)
    : null;
  const undoTitle = lastTurnRow
    ? lastTurnRow.event_type === EventType.AUTOMATIC_OUT ? 'Undo the automatic out' : 'Undo the skip'
    : canUndo ? `Undo last pitch (${lastPitchOutcome ?? ''})` : 'Nothing to undo';

  async function handleUndo() {
    if (lastTurnRow) {
      await recordEvent(EventType.EVENT_VOIDED, {
        voidedEventId: lastTurnRow.id,
        voidedSequenceNumber: lastTurnRow.sequence_number,
      });
      return;
    }
    if (!lastPitchRow) return;
    // Record a revert marker that tells effectiveEventRows to drop everything
    // after the pitch being undone. The marker is itself appended to eventRows
    // (preserving the append-only log) and takes effect on the next render.
    const revertToSeq = (lastPitchRow.sequence_number as number) - 1;
    await recordEvent('pitch_reverted', { revertToSequenceNumber: revertToSeq });
    // Clear any in-flight UI state that belongs to the reverted at-bat
    setInPlayPending(false);
    setFieldPlay(EMPTY_FIELD_PLAY);
    setHardHit(null);
    setPendingResult(null);
    setPendingTrajectory(null);
    setErrorPending(false);
    setFieldingSequencePending(false);
    setStashedOutResult(null);
    setSacChoicePending(false);
    setStashedSacFieldingSequence([]);
    setOutAssignmentPending(false);
    setOutAssignments([]);
    setDpThirdScored(null);
    setFcRunnerOutPending(false);
    setFcOutRunnerId(null);
  }

  async function handleInningChange() {
    await recordEvent('inning_change', {});
  }

  async function handlePitchingChange(newPitcherId: string, isOpponent = false) {
    const outgoingPitcherId = activePitcherId ?? '';
    await recordEvent('pitching_change', {
      newPitcherId,
      outgoingPitcherId,
      ...(isOpponent ? { isOpponentChange: true } : {}),
    });
    setShowPitchingChange(false);
  }

  // Pitch outcome buttons are enabled once all enabled annotations are filled in
  // The field location is required before an in-play result only while
  // spray-chart capture is on (a phone game can turn hit location off).
  const sprayPointMissing = trackingConfig.sprayChart && !fieldPlay.location;

  const field = fieldControls({
    pendingResult, fieldingSequencePending, errorPending, sacChoicePending, fcRunnerOutPending,
  });
  const errorFielder = FIELDING_POSITION_NUMBERS.find(({ number }) => number === fieldPlay.firstFielder);
  // With no ball on it (the chart was switched off and on again) the field
  // can't take a fielder, so the grid stands in until the ball is placed.
  const fielderTapsOnField = trackingConfig.sprayChart && fieldPlay.location !== null;
  const undoneSequence = undoFielding(fieldingSequence, fielderTapsOnField);
  // Only a play of two or three outs has a second putout to give one fielder.
  const repeatable =
    fielderTapsOnField &&
    (stashedOutResult === 'double_play' || stashedOutResult === 'triple_play') &&
    fieldingSequence.length < MAX_FIELDING_PLAY_ORDER
      ? FIELDING_POSITION_NUMBERS.find(({ number }) => number === fieldingSequence[fieldingSequence.length - 1])
      : undefined;

  const pitchAnnotationsReady =
    (!trackingConfig.pitchType     || pitchType    !== null) &&
    (!trackingConfig.pitchLocation || zoneLocation !== null);

  const vsAt = isHome ? 'vs' : '@';
  const usScore = isHome ? gameState.homeScore : gameState.awayScore;
  const themScore = isHome ? gameState.awayScore : gameState.homeScore;

  return (
    <div className="min-h-screen bg-gray-50">
      {/* ── Save error banner ────────────────────────────────── */}
      {saveError && (
        <div className="bg-red-50 border-b border-red-200 px-6 py-2 flex items-center justify-between">
          <p className="text-sm text-red-700 font-medium">{saveError}</p>
          <button
            onClick={() => setSaveError(null)}
            className="text-red-500 hover:text-red-700 text-sm ml-4"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* ── Header ──────────────────────────────────────────── */}
      <div className="bg-white border-b border-gray-200 px-6 py-3 flex items-center justify-between">
        <Link
          href={backHref ?? (isDemo ? '/games' : `/games/${game.id}`)}
          className="text-sm text-brand-700 hover:underline"
        >
          ← {isDemo ? 'Exit Demo' : 'Back'}
        </Link>
        <h1 className="text-sm font-semibold text-gray-700">
          {vsAt} {game.opponentName}
        </h1>
        <div className="flex items-center gap-2">
          {isCoach && (
            <button
              onClick={() => setShowSettings((s) => !s)}
              title="Scoring options"
              className={`p-1.5 rounded-lg transition-colors ${
                showSettings
                  ? 'bg-brand-100 text-brand-700'
                  : 'text-gray-400 hover:text-gray-600 hover:bg-gray-100'
              }`}
            >
              {/* Gear icon */}
              <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className="w-4 h-4">
                <path fillRule="evenodd" d="M7.84 1.804A1 1 0 0 1 8.82 1h2.36a1 1 0 0 1 .98.804l.331 1.652a6.993 6.993 0 0 1 1.929 1.115l1.598-.54a1 1 0 0 1 1.186.447l1.18 2.044a1 1 0 0 1-.205 1.251l-1.267 1.113a7.047 7.047 0 0 1 0 2.228l1.267 1.113a1 1 0 0 1 .205 1.251l-1.18 2.044a1 1 0 0 1-1.186.447l-1.598-.54a6.993 6.993 0 0 1-1.929 1.115l-.33 1.652a1 1 0 0 1-.98.804H8.82a1 1 0 0 1-.98-.804l-.331-1.652a6.993 6.993 0 0 1-1.929-1.115l-1.598.54a1 1 0 0 1-1.186-.447l-1.18-2.044a1 1 0 0 1 .205-1.251l1.267-1.114a7.05 7.05 0 0 1 0-2.227L1.821 7.773a1 1 0 0 1-.205-1.251l1.18-2.044a1 1 0 0 1 1.186-.447l1.598.54A6.992 6.992 0 0 1 7.51 3.456l.33-1.652ZM10 13a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z" clipRule="evenodd" />
              </svg>
            </button>
          )}
          {isDemo ? (
            <span className="text-xs bg-amber-50 text-amber-700 border border-amber-200 px-2 py-0.5 rounded-full font-semibold">
              Demo
            </span>
          ) : (
            <span className="text-xs bg-green-50 text-green-700 border border-green-200 px-2 py-0.5 rounded-full">
              In Progress
            </span>
          )}
        </div>
      </div>

      {/* ── Settings panel ──────────────────────────────────── */}
      {showSettings && isCoach && (
        <div className="bg-white border-b border-gray-200 px-6 py-4">
          <div className="max-w-7xl mx-auto space-y-3">
            <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide">
              Scoring options
            </p>
            {/* Only what the team's plan includes can be turned on. */}
            {planTracking.pitchTypeLocation && (
              <>
                <ConfigToggle
                  id="cfg-pitch-type"
                  checked={trackingConfig.pitchType}
                  onChange={(v) => setLocalConfig((c) => ({ ...c, pitchType: v }))}
                  label="Track pitch type"
                />
                <ConfigToggle
                  id="cfg-pitch-location"
                  checked={trackingConfig.pitchLocation}
                  onChange={(v) => setLocalConfig((c) => ({ ...c, pitchLocation: v }))}
                  label="Track pitch location"
                />
              </>
            )}
            {planTracking.sprayCharts && (
              <ConfigToggle
                id="cfg-spray-chart"
                checked={trackingConfig.sprayChart}
                onChange={(v) => {
                  setLocalConfig((c) => ({ ...c, sprayChart: v }));
                  // The ball and its first fielder go with the field; the throws stay.
                  if (!v) setFieldPlay(withoutField);
                }}
                label="Batter spray chart"
              />
            )}
            {planTrackingNote(planTracking) && (
              <p className="text-xs text-gray-500">{planTrackingNote(planTracking)}</p>
            )}
          </div>
        </div>
      )}

      {/* ── Demo Mode Banner ─────────────────────────────────── */}
      {isDemo && (
        <div className="bg-amber-50 border-b border-amber-200 px-6 py-3">
          <div className="max-w-7xl mx-auto flex items-center justify-between gap-4">
            <div>
              <p className="text-sm font-semibold text-amber-800">Practice Mode</p>
              <p className="text-xs text-amber-700 mt-0.5">
                Try the scoring controls. No data is saved — this is just for learning.
              </p>
            </div>
            <button
              onClick={handleReset}
              className="shrink-0 text-xs font-medium text-amber-700 border border-amber-300 bg-white hover:bg-amber-50 px-3 py-1.5 rounded-lg transition-colors"
            >
              Reset Game
            </button>
          </div>
        </div>
      )}

      <div className="max-w-7xl mx-auto px-3 sm:px-4 lg:px-6 py-4 sm:py-6 space-y-4">
        {/* ── Scoreboard: compact, high-contrast game state like mobile ── */}
        <section className="overflow-hidden rounded-xl bg-brand-900 text-white">
          <div className="flex items-center justify-between px-4 pt-4 sm:px-6">
            <p className="text-xs font-semibold tracking-wide text-blue-200">
              {gameState.isTopOfInning ? 'Top' : 'Bottom'} {gameState.inning}
            </p>
            <p className="text-xs font-medium text-blue-100">
              {gameState.outs} out{gameState.outs === 1 ? '' : 's'}
            </p>
          </div>
          <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-4 px-4 pb-5 pt-2 text-center sm:px-10 sm:pb-6">
            <div className="min-w-0">
              <p className="truncate text-xs font-medium text-blue-200 sm:text-sm">Us</p>
              <p className="text-4xl font-bold leading-none sm:text-5xl">{usScore}</p>
            </div>
            <span className="text-2xl font-light text-blue-300">–</span>
            <div className="min-w-0">
              <p className="truncate text-xs font-medium text-blue-200 sm:text-sm">{game.opponentName}</p>
              <p className="text-4xl font-bold leading-none sm:text-5xl">{themScore}</p>
            </div>
          </div>
        </section>

        {/* ── Pitch count: same B/S/O dots as the mobile scorer ── */}
        <section className="flex items-center gap-2 rounded-xl border border-gray-200 bg-white px-3 py-3 sm:gap-4 sm:px-6">
          <div className="flex flex-1 items-center justify-center gap-2 sm:gap-10">
            {([
              { label: 'B', value: gameState.balls, total: 4, color: 'bg-green-500 border-green-600' },
              { label: 'S', value: gameState.strikes, total: 3, color: 'bg-yellow-400 border-yellow-500' },
              { label: 'O', value: gameState.outs, total: 3, color: 'bg-red-500 border-red-600' },
            ]).map(({ label, value, total, color }) => (
              <div key={label} className="flex flex-col items-center gap-1">
                <span className="text-xs font-semibold text-gray-500">{label}</span>
                <span className="flex gap-1 sm:gap-1.5" aria-label={`${label}: ${value} of ${total}`}>
                  {Array.from({ length: total }, (_, index) => (
                    <Dot key={index} filled={index < value} color={color} />
                  ))}
                </span>
              </div>
            ))}
          </div>
          {isCoach && (
            <button
              onClick={handleUndo}
              disabled={!canUndo}
              title={undoTitle}
              className={`shrink-0 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 ${
                canUndo
                  ? 'border-gray-300 text-gray-600 hover:border-red-300 hover:bg-red-50 hover:text-red-600'
                  : 'cursor-not-allowed border-gray-200 text-gray-300'
              }`}
            >
              ← Undo
            </button>
          )}
        </section>

        <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_20rem] xl:grid-rows-[auto_1fr] xl:gap-x-6 xl:gap-y-4">
          {/* ── Runners and active matchup ── */}
          <section className="order-1 grid grid-cols-[minmax(0,120px)_minmax(0,1fr)] items-center gap-3 rounded-xl border border-gray-200 bg-white p-3 sm:grid-cols-[minmax(0,160px)_minmax(0,1fr)] sm:gap-5 sm:p-5 xl:col-start-1 xl:row-start-1">
            <div className="flex flex-col items-center gap-1">
              <p className="text-xs font-medium text-gray-500">Runners</p>
              <BaserunnerDiamond runners={gameState.runnersOnBase} labels={runnerLabels} />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 xl:grid-cols-1">
              <div className="min-w-0 border-l-2 border-brand-600 pl-3">
                <p className="text-xs font-medium text-gray-500">At bat</p>
                <p className="mt-0.5 truncate text-base font-semibold text-gray-900 sm:text-lg">
                  {activeBatter
                    ? `${activeBatter.player.firstName} ${activeBatter.player.lastName} #${resolveJersey(activeBatter.playerId, activeBatter.player.jerseyNumber) ?? '—'}`
                    : 'No active batter'}
                </p>
                <p className="mt-0.5 text-xs text-gray-500">{battingTeamName}</p>
              </div>
              <div className="min-w-0">
                <p className="text-xs font-medium text-gray-500">Pitching</p>
                <p className="mt-0.5 truncate text-sm font-semibold text-gray-900 sm:text-base">
                  {activePitcher
                    ? `${activePitcher.player.firstName} ${activePitcher.player.lastName} #${resolveJersey(activePitcher.playerId, activePitcher.player.jerseyNumber) ?? '—'}`
                    : 'No active pitcher'}
                </p>
                <p className="mt-0.5 text-xs text-gray-500">
                  {activePitcherPitchCount} pitches
                </p>
                <p className="mt-1 text-xs text-gray-600">{PITCH_COUNT_REMINDER}</p>
              </div>
            </div>
          </section>

          <BattingOrderPanel
            players={battingOrderPlayers}
            activePlayerId={activeBatterId}
            teamName={battingTeamName}
            className="order-2 xl:col-start-2 xl:row-span-2 xl:row-start-1"
          />

          <section className="order-3 space-y-4 xl:col-start-1 xl:row-start-2">
        {/* ── Jersey Number Prompt (opponent batters without a number) ── */}
        {isCoach && isOpponentBatting && activeBatter &&
         activeBatter.player.jerseyNumber == null &&
         !jerseyOverrides[activeBatter.playerId] &&
         !jerseyPromptDismissed.has(activeBatter.playerId) && (
          <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex items-center gap-3">
            <div className="flex-1">
              <p className="text-sm font-medium text-amber-900">
                Enter jersey # for {activeBatter.player.lastName}
              </p>
              {jerseySaveError && (
                <p className="text-xs text-red-600 mt-1">{jerseySaveError}</p>
              )}
              <div className="flex items-center gap-2 mt-2">
                <input
                  type="text"
                  inputMode="numeric"
                  value={jerseyPromptValue}
                  onChange={(e) => setJerseyPromptValue(e.target.value)}
                  placeholder="#"
                  className="w-16 border border-amber-300 rounded px-2 py-1.5 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-amber-400"
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      if (jerseyPromptValue.trim()) {
                        saveJerseyNumber(activeBatter!.playerId, jerseyPromptValue.trim());
                      }
                    }
                  }}
                />
                <button
                  type="button"
                  onClick={() => {
                    if (jerseyPromptValue.trim()) {
                      saveJerseyNumber(activeBatter!.playerId, jerseyPromptValue.trim());
                    }
                  }}
                  className="bg-amber-600 text-white text-sm font-medium px-3 py-1.5 rounded hover:bg-amber-700 transition-colors"
                >
                  Save
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setJerseyPromptDismissed((prev) => new Set(prev).add(activeBatter!.playerId));
                    setJerseyPromptValue('');
                    setJerseySaveError(null);
                  }}
                  className="text-sm text-amber-700 hover:text-amber-900 transition-colors"
                >
                  Skip
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ── Empty lineup spot: automatic out? ── */}
        {isCoach && vacancyDue && (
          <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 space-y-3">
            <div>
              <p className="text-sm font-semibold text-red-900">
                Empty lineup spot{dueVacancySpot !== null ? ` (#${dueVacancySpot})` : ''} is up
              </p>
              <p className="mt-1 text-xs text-red-800">
                {isOpponentBatting ? game.opponentName : 'Our'} batting order is short after a dropped batter.
                Record an automatic out? It counts as an out for the defense, with the putout to the catcher.
              </p>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => handleEmptySpot(true).catch(() => {})}
                disabled={isDemo || !isBetweenPAs}
                className="flex-1 rounded-lg bg-red-700 px-4 py-2 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-40"
              >
                Yes, automatic out
              </button>
              <button
                type="button"
                onClick={() => handleEmptySpot(false).catch(() => {})}
                disabled={isDemo || !isBetweenPAs}
                className="flex-1 rounded-lg border border-red-300 bg-white px-4 py-2 text-sm font-semibold text-red-900 hover:bg-red-100 disabled:opacity-40"
              >
                No, skip the spot
              </button>
            </div>
          </div>
        )}

        {/* ── Skip the due batter (he stays in the order) ── */}
        {isCoach && !isDemo && !vacancyDue && !inPlayPending && dueBattingSlot && isBetweenPAs && gameState.outs < 3 && !gameState.isFinal && (
          <div className="flex items-center justify-between gap-3 rounded-lg border border-gray-200 bg-white px-3 py-2">
            <p className="text-xs text-gray-600">
              Due up: <span className="font-semibold text-gray-900">
                {dueBattingSlot.player.firstName} {dueBattingSlot.player.lastName}
              </span> · slot {dueBattingSlot.battingOrder}
            </p>
            <button
              type="button"
              onClick={() => handleSkipBatter().catch(() => {})}
              disabled={!!skipError}
              title={skipError ?? 'Pass this batter without a plate appearance. He stays in the order.'}
              className="rounded-lg border border-gray-300 px-3 py-1 text-xs font-semibold text-gray-700 hover:bg-gray-100 disabled:opacity-40"
            >
              Skip batter
            </button>
          </div>
        )}

        {/* ── Inline Batter Assignment (opponent batting, slot not filled) ── */}
        {isCoach && isOpponentBatting && !currentOpponentBatter && !vacancyDue &&
         (opponentRoster ?? []).length > 0 &&
         !skippedSlots.has(expectedOpponentSlot) && (() => {
          const assignedIds = new Set(localOpponentLineup.map((l) => l.playerId));
          const availablePlayers = (opponentRoster ?? []).filter((r) => !assignedIds.has(r.id));
          return (
            <div className="bg-blue-50 border border-blue-200 rounded-xl p-4">
              <p className="text-sm font-medium text-blue-900 mb-2">
                Assign Opponent Batter #{expectedOpponentSlot}
              </p>
              {assignBatterError && (
                <p className="text-xs text-red-600 mb-2">{assignBatterError}</p>
              )}
              {availablePlayers.length === 0 ? (
                <div className="flex flex-wrap items-center gap-3">
                  <p className="text-xs text-blue-700">No unassigned roster players remaining.</p>
                  <button
                    type="button"
                    onClick={skipOpponentSlot}
                    className="text-sm text-blue-700 hover:text-blue-900 transition-colors"
                  >
                    Skip
                  </button>
                </div>
              ) : (
                <div className="flex flex-wrap items-end gap-2">
                  <div>
                    <label className="block text-xs font-medium text-blue-700 mb-1">Player</label>
                    <select
                      value={assignBatterPlayerId}
                      onChange={(e) => setAssignBatterPlayerId(e.target.value)}
                      className="border border-blue-300 rounded px-2 py-1.5 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-400"
                    >
                      <option value="">Select player...</option>
                      {availablePlayers.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.jerseyNumber ? `#${p.jerseyNumber} ` : ''}{p.lastName}, {p.firstName}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-blue-700 mb-1">Position</label>
                    <select
                      value={assignBatterPosition}
                      onChange={(e) => setAssignBatterPosition(e.target.value)}
                      className="border border-blue-300 rounded px-2 py-1.5 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-400"
                    >
                      <option value="">—</option>
                      {ASSIGN_POSITIONS.map((pos) => (
                        <option key={pos} value={pos}>{pos}</option>
                      ))}
                    </select>
                  </div>
                  <button
                    type="button"
                    disabled={!assignBatterPlayerId}
                    onClick={() => {
                      if (assignBatterPlayerId) {
                        assignBatter(assignBatterPlayerId, expectedOpponentSlot, assignBatterPosition);
                      }
                    }}
                    className="bg-blue-600 text-white text-sm font-medium px-3 py-1.5 rounded hover:bg-blue-700 disabled:opacity-50 transition-colors"
                  >
                    Assign as #{expectedOpponentSlot}
                  </button>
                  <button
                    type="button"
                    onClick={skipOpponentSlot}
                    className="text-sm text-blue-700 hover:text-blue-900 transition-colors"
                  >
                    Skip
                  </button>
                </div>
              )}
            </div>
          );
        })()}

        {/* ── Pitch Controls (coaches only) ─────────────────────── */}
        {isCoach && (
          <div className="bg-white rounded-xl border border-gray-200 p-5 space-y-4">

            {/* Pitch type + zone selectors — conditionally shown based on scoring config */}
            {gameState.outs < 3 && (trackingConfig.pitchType || trackingConfig.pitchLocation || trackingConfig.sprayChart) && (
              <div className="space-y-3 pb-3 border-b border-gray-100">
                {trackingConfig.pitchType && (
                  <PitchTypeSelector selected={pitchType} onSelect={setPitchType} />
                )}
                {(trackingConfig.pitchLocation || (trackingConfig.sprayChart && !isOpponentBatting && currentBatter)) && (
                  <div className="flex gap-3 items-start">
                    {trackingConfig.pitchLocation && (
                      <div className="shrink-0">
                        <StrikeZoneGrid selected={zoneLocation} onSelect={setZoneLocation} />
                      </div>
                    )}
                    {trackingConfig.sprayChart && !isOpponentBatting && currentBatter && (
                      <button
                        onClick={() => setShowSprayChart((v) => !v)}
                        className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                          showSprayChart
                            ? 'bg-brand-600 text-white border-brand-700'
                            : 'bg-white border-gray-300 text-gray-600 hover:border-brand-400'
                        }`}
                        title="Toggle batter tendency spray chart"
                      >
                        <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" strokeWidth={1.8} stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" d="M3 13.125C3 12.504 3.504 12 4.125 12h2.25c.621 0 1.125.504 1.125 1.125v6.75C7.5 20.496 6.996 21 6.375 21h-2.25A1.125 1.125 0 0 1 3 19.875v-6.75ZM9.75 8.625c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125v11.25c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 0 1-1.125-1.125V8.625ZM16.5 4.125c0-.621.504-1.125 1.125-1.125h2.25C20.496 3 21 3.504 21 4.125v15.75c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 0 1-1.125-1.125V4.125Z" />
                        </svg>
                        Spray Chart
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

            {gameState.outs >= 3 ? (
              <div className="text-center">
                <p className="text-sm font-semibold text-gray-700 mb-3">3 outs — end of half-inning</p>
                <button
                  onClick={handleInningChange}
                  className="w-full bg-brand-700 text-white font-semibold py-3 rounded-lg hover:bg-brand-800 transition-colors"
                >
                  New Inning →
                </button>
              </div>
            ) : inPlayPending ? (
              <div className="space-y-3">
                {/* Field spray chart — hidden during out-assignment step (already captured) */}
                {!outAssignmentPending && trackingConfig.sprayChart && (
                  <HitLocationPicker
                    play={fieldPlay}
                    showFielders={pendingResult !== 'home_run'}
                    locked={field.locked}
                    onPlaceBall={(point) => setFieldPlay(placeBall(point, true))}
                    onDropFielder={(position, point) => setFieldPlay(dropFielder(position, point))}
                    onPressFielder={(position) =>
                      setFieldPlay((play) =>
                        pressFielder(play, position, field.taps, MAX_FIELDING_PLAY_ORDER),
                      )
                    }
                    onClear={field.canClear ? () => setFieldPlay(EMPTY_FIELD_PLAY) : null}
                  />
                )}

                {outAssignmentPending ? (
                  /* ── Step 4: Assign outs to players (DP / TP only) ── */
                  (() => {
                    const numOuts = stashedOutResult === 'triple_play' ? 3 : 2;
                    const ordinals = ['1st', '2nd', '3rd'];
                    const availablePlayers: { id: string; label: string }[] = [];
                    if (activeBatterId && activeBatter) {
                      availablePlayers.push({
                        id: activeBatterId,
                        label: `Batter — ${activeBatter.player.lastName}`,
                      });
                    }
                    if (gameState.runnersOnBase.first) {
                      availablePlayers.push({
                        id: gameState.runnersOnBase.first,
                        label: `Runner on 1st — ${getRunnerLabel(gameState.runnersOnBase.first)}`,
                      });
                    }
                    if (gameState.runnersOnBase.second) {
                      availablePlayers.push({
                        id: gameState.runnersOnBase.second,
                        label: `Runner on 2nd — ${getRunnerLabel(gameState.runnersOnBase.second)}`,
                      });
                    }
                    if (gameState.runnersOnBase.third) {
                      availablePlayers.push({
                        id: gameState.runnersOnBase.third,
                        label: `Runner on 3rd — ${getRunnerLabel(gameState.runnersOnBase.third)}`,
                      });
                    }
                    // A double play that retires one runner other than the
                    // runner on 3rd leaves him there: ask whether he scored.
                    const retiredRunnerIds = outAssignments.filter(
                      (playerId): playerId is string => !!playerId && playerId !== activeBatterId,
                    );
                    const retiredBase: 1 | 2 | 3 | undefined =
                      retiredRunnerIds.length !== 1 ? undefined
                        : retiredRunnerIds[0] === gameState.runnersOnBase.first ? 1
                        : retiredRunnerIds[0] === gameState.runnersOnBase.second ? 2
                        : retiredRunnerIds[0] === gameState.runnersOnBase.third ? 3
                        : undefined;
                    const thirdRunnerLeft = stashedOutResult === 'double_play'
                      ? doublePlayRunnerOnThird(gameState.runnersOnBase, retiredBase)
                      : null;
                    return (
                      <div>
                        <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1">
                          Who was put out?
                        </p>
                        <p className="text-xs text-gray-400 mb-3">
                          Assign each out to the batter or a baserunner.
                        </p>
                        <div className="space-y-2">
                          {Array.from({ length: numOuts }, (_, i) => (
                            <div key={i}>
                              <p className="text-xs text-gray-500 mb-1">{ordinals[i]} Out</p>
                              <select
                                value={outAssignments[i] ?? ''}
                                onChange={(e) => {
                                  setOutAssignments((prev) => {
                                    const next = [...prev];
                                    next[i] = e.target.value || null;
                                    return next;
                                  });
                                }}
                                className="w-full text-sm border border-gray-300 rounded-lg px-3 py-1.5 focus:outline-none focus:border-brand-400"
                              >
                                <option value="">Select player…</option>
                                {availablePlayers.map((p) => (
                                  <option key={p.id} value={p.id}>{p.label}</option>
                                ))}
                              </select>
                            </div>
                          ))}
                        </div>
                        {thirdRunnerLeft && (
                          <fieldset className="mt-3">
                            <legend className="text-xs text-gray-500 mb-1">
                              Did the runner on 3rd — {getRunnerLabel(thirdRunnerLeft)} — score on the play?
                            </legend>
                            <div className="flex gap-2">
                              {([true, false] as const).map((scored) => (
                                <button
                                  key={String(scored)}
                                  type="button"
                                  aria-pressed={dpThirdScored === scored}
                                  onClick={() => setDpThirdScored(scored)}
                                  className={`flex-1 py-1.5 text-sm font-medium rounded-lg border transition-colors ${
                                    dpThirdScored === scored
                                      ? 'bg-brand-700 border-brand-700 text-white'
                                      : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'
                                  }`}
                                >
                                  {scored ? 'Scored' : 'Held at 3rd'}
                                </button>
                              ))}
                            </div>
                          </fieldset>
                        )}
                        <div className="flex items-center gap-3 mt-3">
                          <button
                            onClick={() => {
                              handleInPlay(
                                stashedOutResult!,
                                pendingTrajectory ?? 'ground_ball',
                                fieldingSequence,
                                outAssignments,
                                thirdRunnerLeft ? dpThirdScored ?? undefined : undefined,
                              );
                            }}
                            disabled={!!thirdRunnerLeft && dpThirdScored === null}
                            className="flex-1 py-2 text-sm font-semibold rounded-lg bg-brand-700 text-white hover:bg-brand-800 transition-colors disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-brand-700"
                          >
                            {stashedOutResult === 'double_play' ? 'Record DP' : 'Record TP'}
                            {fieldingSequence.length > 0 ? ` (${formatFieldingSequence(fieldingSequence)})` : ''}
                          </button>
                          <button
                            onClick={() => {
                              handleInPlay(stashedOutResult!, pendingTrajectory ?? 'ground_ball', fieldingSequence);
                            }}
                            className="text-xs text-gray-400 hover:text-gray-600 underline"
                          >
                            Skip
                          </button>
                        </div>
                        <button
                          onClick={() => {
                            setOutAssignmentPending(false);
                            startThrows(fieldingSequence);
                            setFieldingSequencePending(true);
                          }}
                          className="text-xs text-gray-400 hover:text-gray-600 mt-2 block"
                        >
                          ← Back to fielding sequence
                        </button>
                      </div>
                    );
                  })()
                ) : fcRunnerOutPending ? (
                  /* ── Step 4b: Fielder's choice — which runner is called out? ── */
                  (() => {
                    const onBaseRunners: { id: string; label: string; base: 1 | 2 | 3 }[] = [];
                    if (gameState.runnersOnBase.first) {
                      onBaseRunners.push({ id: gameState.runnersOnBase.first, base: 1, label: `1st — ${getRunnerLabel(gameState.runnersOnBase.first)}` });
                    }
                    if (gameState.runnersOnBase.second) {
                      onBaseRunners.push({ id: gameState.runnersOnBase.second, base: 2, label: `2nd — ${getRunnerLabel(gameState.runnersOnBase.second)}` });
                    }
                    if (gameState.runnersOnBase.third) {
                      onBaseRunners.push({ id: gameState.runnersOnBase.third, base: 3, label: `3rd — ${getRunnerLabel(gameState.runnersOnBase.third)}` });
                    }
                    return (
                      <div>
                        <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1">
                          Which runner is called out?
                        </p>
                        <p className="text-xs text-gray-400 mb-3">
                          Batter reaches 1st. All other runners advance one base.
                        </p>
                        {onBaseRunners.length === 0 ? (
                          <p className="text-xs text-gray-500 italic mb-3">No runners on base — batter will be placed on 1st.</p>
                        ) : (
                          <div className="space-y-1.5 mb-3">
                            {onBaseRunners.map((r) => (
                              <button
                                key={r.id}
                                onClick={() => setFcOutRunnerId(fcOutRunnerId === r.id ? null : r.id)}
                                className={`w-full text-left px-3 py-2 text-sm rounded-lg border transition-colors ${
                                  fcOutRunnerId === r.id
                                    ? 'bg-brand-50 border-brand-400 text-brand-800 font-medium'
                                    : 'bg-white border-gray-200 text-gray-700 hover:border-gray-300'
                                }`}
                              >
                                {r.label}
                              </button>
                            ))}
                          </div>
                        )}
                        <div className="flex items-center gap-3">
                          <button
                            onClick={() => handleFielderChoice(fcOutRunnerId)}
                            disabled={onBaseRunners.length > 0 && fcOutRunnerId == null}
                            className="flex-1 py-2 text-sm font-semibold rounded-lg bg-brand-700 text-white hover:bg-brand-800 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                          >
                            Record FC
                            {fieldingSequence.length > 0 ? ` (${formatFieldingSequence(fieldingSequence)})` : ''}
                          </button>
                          <button
                            onClick={() => handleFielderChoice(null)}
                            className="text-xs text-gray-400 hover:text-gray-600 underline"
                          >
                            Skip
                          </button>
                        </div>
                        <button
                          onClick={() => {
                            setFcRunnerOutPending(false);
                            startThrows(fieldingSequence);
                            setFieldingSequencePending(true);
                          }}
                          className="text-xs text-gray-400 hover:text-gray-600 mt-2 block"
                        >
                          ← Back to fielding sequence
                        </button>
                      </div>
                    );
                  })()
                ) : sacChoicePending ? (
                  /* ── Step 4 (out only): was this a sacrifice? ── */
                  <div>
                    <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">
                      Was this a sacrifice?
                    </p>
                    <p className="text-xs text-gray-500 mb-3">
                      Tag this {(pendingTrajectory ?? 'out').replace('_', ' ')} as a sacrifice (PA but
                      not an AB) or record it as a regular out.
                    </p>
                    <div className="grid grid-cols-1 gap-2">
                      <button
                        onClick={() =>
                          handleInPlay(
                            'out',
                            pendingTrajectory ?? 'ground_ball',
                            stashedSacFieldingSequence,
                          )
                        }
                        className="py-2 text-sm font-semibold rounded-lg border border-gray-300 bg-gray-50 hover:bg-gray-100 transition-colors"
                      >
                        Regular out
                      </button>
                      {sacFlyEligible && (
                        <button
                          onClick={() =>
                            handleInPlaySacrifice(
                              'sacrifice_fly',
                              pendingTrajectory ?? 'fly_ball',
                              stashedSacFieldingSequence,
                            )
                          }
                          className="py-2 text-sm font-semibold rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 transition-colors"
                        >
                          Sacrifice fly
                        </button>
                      )}
                      {sacBuntEligible && (
                        <button
                          onClick={() =>
                            handleInPlaySacrifice(
                              'sacrifice_bunt',
                              pendingTrajectory ?? 'ground_ball',
                              stashedSacFieldingSequence,
                            )
                          }
                          className="py-2 text-sm font-semibold rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 transition-colors"
                        >
                          Sacrifice bunt
                        </button>
                      )}
                    </div>
                    <button
                      onClick={() => {
                        // Send the user back to the fielding-sequence step with
                        // the sequence they had collected restored.
                        setSacChoicePending(false);
                        startThrows(stashedSacFieldingSequence);
                        setStashedSacFieldingSequence([]);
                        setFieldingSequencePending(true);
                      }}
                      className="text-xs text-gray-400 hover:text-gray-600 mt-2 block"
                    >
                      ← Back to fielding sequence
                    </button>
                  </div>
                ) : fieldingSequencePending && stashedOutResult ? (
                  /* ── Step 3: Fielding sequence picker (for outs) ── */
                  <div>
                    <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">
                      Fielding play order (up to {MAX_FIELDING_PLAY_ORDER})
                    </p>
                    {fieldingSequence.length > 0 && (
                      <div className="flex items-center gap-2 mb-2">
                        <span className="text-lg font-bold text-gray-900 tracking-wider">
                          {formatFieldingSequence(fieldingSequence)}
                        </span>
                        {undoneSequence.length < fieldingSequence.length && (
                          <button
                            onClick={() => setFieldPlay((play) => ({ ...play, sequence: undoneSequence }))}
                            className="text-xs text-gray-400 hover:text-gray-600 underline"
                          >
                            Undo
                          </button>
                        )}
                        {repeatable && (
                          <button
                            title={`${repeatable.label} made the next putout too`}
                            onClick={() =>
                              setFieldPlay((play) => ({
                                ...play,
                                sequence: repeatThrow(play.sequence, MAX_FIELDING_PLAY_ORDER),
                              }))
                            }
                            className="text-xs text-gray-400 hover:text-gray-600 underline"
                          >
                            {repeatable.abbr} again
                          </button>
                        )}
                      </div>
                    )}
                    {fielderTapsOnField ? (
                      <p className="text-xs text-gray-400">
                        Tap fielders on the field in the order they threw the ball
                      </p>
                    ) : (
                      <div className="grid grid-cols-3 gap-2">
                        {FIELDING_POSITION_NUMBERS.map(({ number, abbr }) => (
                          <button
                            key={number}
                            onClick={() => {
                              setFieldPlay((play) => ({
                                ...play,
                                sequence: [...play.sequence, number].slice(0, MAX_FIELDING_PLAY_ORDER),
                              }));
                            }}
                            disabled={fieldingSequence.length >= MAX_FIELDING_PLAY_ORDER}
                            className="py-2 text-sm font-medium rounded-lg border border-gray-300 bg-gray-50 hover:bg-gray-100 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                          >
                            {number} — {abbr}
                          </button>
                        ))}
                      </div>
                    )}
                    <div className="flex items-center gap-3 mt-3">
                      <button
                        onClick={() => {
                          if (stashedOutResult === 'double_play' || stashedOutResult === 'triple_play') {
                            const numOuts = stashedOutResult === 'triple_play' ? 3 : 2;
                            setOutAssignments(new Array(numOuts).fill(null));
                            setOutAssignmentPending(true);
                            setFieldingSequencePending(false);
                          } else if (stashedOutResult === 'field_choice') {
                            setFcOutRunnerId(null);
                            setFcRunnerOutPending(true);
                            setFieldingSequencePending(false);
                          } else if (stashedOutResult === 'out' && anySacEligible) {
                            // Stash the sequence and ask whether this was a sacrifice
                            // before recording. handleInPlay / handleInPlaySacrifice
                            // will own the actual event emission.
                            setStashedSacFieldingSequence(fieldingSequence);
                            setFieldingSequencePending(false);
                            setSacChoicePending(true);
                          } else {
                            handleInPlay(stashedOutResult, pendingTrajectory ?? 'ground_ball', fieldingSequence);
                          }
                        }}
                        disabled={fieldingSequence.length === 0}
                        className="flex-1 py-2 text-sm font-semibold rounded-lg border transition-colors disabled:opacity-40 disabled:cursor-not-allowed bg-brand-700 text-white hover:bg-brand-800 disabled:hover:bg-brand-700"
                      >
                        {stashedOutResult === 'field_choice'
                          ? 'Next: Select Out Runner'
                          : (stashedOutResult === 'double_play' || stashedOutResult === 'triple_play')
                            ? 'Next: Assign Outs'
                            : 'Record Out'}
                        {fieldingSequence.length > 0 ? ` (${formatFieldingSequence(fieldingSequence)})` : ''}
                      </button>
                      <button
                        onClick={() => {
                          skipThrows();
                          if (stashedOutResult === 'double_play' || stashedOutResult === 'triple_play') {
                            const numOuts = stashedOutResult === 'triple_play' ? 3 : 2;
                            setOutAssignments(new Array(numOuts).fill(null));
                            setOutAssignmentPending(true);
                            setFieldingSequencePending(false);
                          } else if (stashedOutResult === 'field_choice') {
                            setFcOutRunnerId(null);
                            setFcRunnerOutPending(true);
                            setFieldingSequencePending(false);
                          } else if (stashedOutResult === 'out' && anySacEligible) {
                            // No fielding sequence captured — still ask the sac question.
                            setStashedSacFieldingSequence([]);
                            setFieldingSequencePending(false);
                            setSacChoicePending(true);
                          } else {
                            handleInPlay(stashedOutResult, pendingTrajectory ?? 'ground_ball');
                          }
                        }}
                        className="text-xs text-gray-400 hover:text-gray-600 underline"
                      >
                        {stashedOutResult === 'field_choice' ? 'Skip sequence' : stashedOutResult === 'double_play' || stashedOutResult === 'triple_play' ? 'Skip sequence' : 'Skip'}
                      </button>
                    </div>
                    <button
                      onClick={() => {
                        setFieldingSequencePending(false);
                        startThrows();
                        setPendingTrajectory(null);
                        setPendingResult(stashedOutResult);
                        setStashedOutResult(null);
                      }}
                      className="text-xs text-gray-400 hover:text-gray-600 mt-2 block"
                    >
                      ← Back to trajectory
                    </button>
                  </div>
                ) : errorPending ? (
                  /* ── Error fielder picker ── */
                  <div>
                    <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">
                      Who made the error?
                    </p>
                    {fielderTapsOnField ? (
                      <>
                        <p className="text-xs text-gray-400 mb-2">
                          Tap or drag a fielder on the field to change who made it
                        </p>
                        <button
                          onClick={() => { if (errorFielder) handleError(errorFielder.number); }}
                          disabled={!errorFielder}
                          className="w-full py-2 text-sm font-semibold rounded-lg border border-red-200 bg-red-50 text-red-700 hover:bg-red-100 disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-red-50 transition-colors"
                        >
                          Error{errorFielder ? ` — ${errorFielder.abbr}` : ''}
                        </button>
                      </>
                    ) : (
                      <div className="grid grid-cols-3 gap-2">
                        {FIELDING_POSITION_NUMBERS.map(({ number, abbr }) => (
                          <button
                            key={number}
                            onClick={() => handleError(number)}
                            className="py-2 text-sm font-medium rounded-lg border border-red-200 bg-red-50 text-red-700 hover:bg-red-100 transition-colors"
                          >
                            {number} — {abbr}
                          </button>
                        ))}
                      </div>
                    )}
                    <button
                      onClick={() => { setErrorPending(false); setPendingTrajectory(null); setPendingResult('error'); }}
                      className="text-xs text-gray-400 hover:text-gray-600 mt-2 block"
                    >
                      ← Back to trajectory
                    </button>
                  </div>
                ) : pendingResult !== null ? (
                  /* ── Step 2: Trajectory picker ── */
                  <div>
                    {pendingResult !== 'home_run' && (
                      <div className="mb-3">
                        <HardHitRow value={hardHit} onChange={setHardHit} />
                      </div>
                    )}
                    <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">
                      How was it hit?
                    </p>
                    <div className="grid grid-cols-3 gap-2">
                      {[
                        { label: 'Ground Ball', value: 'ground_ball' },
                        { label: 'Line Drive',  value: 'line_drive' },
                        { label: 'Fly Ball',    value: 'fly_ball' },
                      ].map(({ label, value }) => (
                        <button
                          key={value}
                          onClick={() => {
                            if (pendingResult === 'error') {
                              setPendingTrajectory(value);
                              setErrorPending(true);
                              setPendingResult(null);
                            } else if (
                              pendingResult === 'out' ||
                              pendingResult === 'field_choice' ||
                              pendingResult === 'double_play' ||
                              pendingResult === 'triple_play'
                            ) {
                              setStashedOutResult(pendingResult);
                              setPendingTrajectory(value);
                              setPendingResult(null);
                              setFieldingSequencePending(true);
                              startThrows();
                            } else {
                              handleInPlay(pendingResult, value);
                            }
                          }}
                          className="py-2 text-sm font-medium rounded-lg border border-gray-300 bg-gray-50 hover:bg-gray-100 transition-colors"
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    <button
                      onClick={() => setPendingResult(null)}
                      className="text-xs text-gray-400 hover:text-gray-600 mt-2 block"
                    >
                      ← Back to result
                    </button>
                  </div>
                ) : (
                  /* ── Step 1: Result buttons ── */
                  <div>
                    <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">
                      In play — what happened?
                    </p>
                    <div className="grid grid-cols-3 gap-2">
                      {([
                        { value: 'single',      label: 'Single' },
                        { value: 'double',      label: 'Double' },
                        { value: 'triple',      label: 'Triple' },
                        { value: 'home_run',    label: 'HR' },
                        { value: 'out',         label: 'Out' },
                        { value: 'double_play', label: 'DP' },
                        { value: 'triple_play', label: 'TP' },
                        { value: 'field_choice', label: 'FC' },
                      ] as const).map(({ value, label }) => (
                        <button
                          key={value}
                          onClick={() => setPendingResult(value)}
                          disabled={sprayPointMissing}
                          className="py-2 text-sm font-medium rounded-lg border transition-colors disabled:opacity-40 disabled:cursor-not-allowed border-gray-300 bg-gray-50 hover:bg-gray-100 disabled:hover:bg-gray-50"
                        >
                          {label}
                        </button>
                      ))}
                      <button
                        onClick={() => setPendingResult('error')}
                        disabled={sprayPointMissing}
                        className="py-2 text-sm font-medium rounded-lg border transition-colors disabled:opacity-40 disabled:cursor-not-allowed border-red-200 bg-red-50 text-red-700 hover:bg-red-100 disabled:hover:bg-red-50"
                      >
                        Error
                      </button>
                    </div>
                    {sprayPointMissing && (
                      <p className="text-xs text-gray-400 mt-2">Drag a fielder to the ball, or tap the field, to mark where it was hit</p>
                    )}
                  </div>
                )}

                <button
                  onClick={() => { setInPlayPending(false); resetAnnotations(); }}
                  className="text-xs text-gray-400 hover:text-gray-600"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <>
                {!canRecord && !vacancyDue && (
                  <div
                    role="alert"
                    aria-live="assertive"
                    className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-800"
                  >
                    <p className="font-semibold">Set active batter and pitcher to start recording</p>
                    <p className="text-xs mt-1">
                      {activeBatterId == null && activePitcherId == null
                        ? 'No active batter or pitcher — '
                        : activeBatterId == null
                          ? 'No active batter — '
                          : 'No active pitcher — '}
                      open the lineup and fill the batting order / starting pitcher before logging events. Events without attribution are silently dropped from stats.
                    </p>
                  </div>
                )}
                <div>
                  <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">Pitch outcome</p>
                  <div className="grid grid-cols-3 gap-2">
                    {[
                      { label: 'Ball',     outcome: 'ball' },
                      { label: 'Called K', outcome: 'called_strike' },
                      { label: 'Swing K',  outcome: 'swinging_strike' },
                    ].map(({ label, outcome }) => (
                      <button
                        key={outcome}
                        onClick={() => handlePitch(outcome)}
                        disabled={!pitchAnnotationsReady || !canRecord}
                        className="py-2.5 text-sm font-medium rounded-lg border transition-colors disabled:opacity-40 disabled:cursor-not-allowed border-gray-300 bg-white hover:bg-gray-50 disabled:hover:bg-white"
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <div className="grid grid-cols-2 gap-2 mt-2">
                    <button
                      onClick={() => handlePitch('foul')}
                      disabled={!pitchAnnotationsReady || !canRecord}
                      className="py-2.5 text-sm font-medium rounded-lg border transition-colors disabled:opacity-40 disabled:cursor-not-allowed border-gray-300 bg-white hover:bg-gray-50 disabled:hover:bg-white"
                    >
                      Foul
                    </button>
                    <button
                      onClick={() => handlePitch('foul_tip')}
                      disabled={!pitchAnnotationsReady || !canRecord}
                      className="py-2.5 text-sm font-medium rounded-lg border transition-colors disabled:opacity-40 disabled:cursor-not-allowed border-gray-300 bg-white hover:bg-gray-50 disabled:hover:bg-white"
                      title="Foul tip caught by catcher — strike (K on 2 strikes)"
                    >
                      Foul Tip {gameState.strikes === 2 ? '— K' : ''}
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-2 mt-2">
                    <button
                      onClick={() => { setWildPitchPending((v) => !v); setPassedBallPending(false); }}
                      className={`py-2 text-sm font-medium rounded-lg border transition-colors ${
                        wildPitchPending
                          ? 'border-orange-400 bg-orange-100 text-orange-800'
                          : 'border-orange-200 bg-orange-50 text-orange-700 hover:bg-orange-100'
                      }`}
                    >
                      {wildPitchPending ? '✓ WP — Wild Pitch' : 'WP — Wild Pitch'}
                    </button>
                    <button
                      onClick={() => { setPassedBallPending((v) => !v); setWildPitchPending(false); }}
                      className={`py-2 text-sm font-medium rounded-lg border transition-colors ${
                        passedBallPending
                          ? 'border-orange-400 bg-orange-100 text-orange-800'
                          : 'border-orange-200 bg-orange-50 text-orange-700 hover:bg-orange-100'
                      }`}
                    >
                      {passedBallPending ? '✓ PB — Passed Ball' : 'PB — Passed Ball'}
                    </button>
                  </div>
                  {!pitchAnnotationsReady && (
                    <p className="text-xs text-gray-400 mt-2">
                      Select{' '}
                      {[
                        trackingConfig.pitchType && !pitchType && 'pitch type',
                        trackingConfig.pitchLocation && zoneLocation === null && 'location',
                      ]
                        .filter(Boolean)
                        .join(' and ')}{' '}
                      above to enable
                    </p>
                  )}
                </div>

                <div>
                  <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">Plate result</p>
                  <div className="grid grid-cols-3 gap-2">
                    {[
                      { label: 'In Play', outcome: 'in_play', handler: () => handlePitch('in_play'), disabled: !pitchAnnotationsReady || !canRecord },
                      { label: 'HBP', outcome: 'hbp', handler: handleHBP, disabled: !pitchAnnotationsReady || !canRecord },
                      { label: 'Balk', outcome: 'balk', handler: handleBalk, disabled: !canRecord },
                    ].map(({ label, outcome, handler, disabled }) => (
                      <button
                        key={outcome}
                        onClick={handler}
                        disabled={disabled}
                        className="py-2.5 text-sm font-medium rounded-lg border transition-colors disabled:opacity-40 disabled:cursor-not-allowed border-brand-200 bg-brand-50 text-brand-700 hover:bg-brand-100 disabled:hover:bg-brand-50"
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        {/* ── Baserunning ─────────────────────────────────────────── */}
        {isCoach && !inPlayPending && Object.values(gameState.runnersOnBase).some(Boolean) && (
          <div className="bg-white rounded-xl border border-gray-200 p-4">
            <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-3">Baserunning</p>
            <div className="space-y-2">
              {(
                [
                  { base: 3 as const, label: '3rd', runnerId: gameState.runnersOnBase.third },
                  { base: 2 as const, label: '2nd', runnerId: gameState.runnersOnBase.second },
                  { base: 1 as const, label: '1st', runnerId: gameState.runnersOnBase.first },
                ] as const
              ).filter((b) => b.runnerId).map(({ base, label, runnerId }) => {
                const nextBase = (base + 1) as 2 | 3 | 4;
                const stealLabel = ({ 2: 'Steal 2nd', 3: 'Steal 3rd', 4: 'Steal Home' } as Record<number, string>)[nextBase];
                const isPendingThis = pendingAdvance?.runnerId === runnerId;
                return (
                  <div key={base}>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-xs font-bold text-gray-500 w-7">{label}</span>
                      <span className="text-xs font-medium text-gray-800 flex-1 min-w-0 truncate">
                        {playerName(runnerId!)}
                      </span>
                      <button
                        onClick={() => handleStolenBase(runnerId!, base)}
                        className="px-2 py-1 text-xs font-medium rounded border border-green-200 bg-green-50 text-green-700 hover:bg-green-100 transition-colors whitespace-nowrap"
                      >
                        {stealLabel}
                      </button>
                      <button
                        onClick={() => handleCaughtStealingClick(runnerId!, base)}
                        className={`px-2 py-1 text-xs font-medium rounded border transition-colors ${pendingCSPickoff?.type === 'cs' && pendingCSPickoff?.runnerId === runnerId ? 'border-red-400 bg-red-100 text-red-800' : 'border-red-200 bg-red-50 text-red-700 hover:bg-red-100'}`}
                      >
                        CS
                      </button>
                      <button
                        onClick={() => handlePickoffOutClick(runnerId!, base)}
                        className={`px-2 py-1 text-xs font-medium rounded border transition-colors ${pendingCSPickoff?.type === 'pickoff' && pendingCSPickoff?.runnerId === runnerId ? 'border-orange-400 bg-orange-100 text-orange-800' : 'border-orange-200 bg-orange-50 text-orange-700 hover:bg-orange-100'}`}
                        title="Pickoff — runner out"
                      >
                        PO Out
                      </button>
                      <button
                        onClick={() => handlePickoffSafe(runnerId!, base)}
                        className="px-2 py-1 text-xs font-medium rounded border border-gray-200 bg-gray-50 text-gray-500 hover:bg-gray-100 transition-colors"
                        title="Pickoff attempt — runner safe"
                      >
                        PO Safe
                      </button>
                      <button
                        onClick={() => handleBaserunnerOutAdvancing(runnerId!, base)}
                        className="px-2 py-1 text-xs font-medium rounded border border-red-200 bg-red-50 text-red-700 hover:bg-red-100 transition-colors whitespace-nowrap"
                        title="Runner thrown out advancing during the play"
                      >
                        Out Adv
                      </button>
                      {base < 3 && (
                        <button
                          onClick={() => handleAdvanceClick(runnerId!, base, (base + 1) as 2 | 3)}
                          className={`px-2 py-1 text-xs font-medium rounded border transition-colors ${isPendingThis && pendingAdvance?.toBase === base + 1 ? 'border-brand-400 bg-brand-50 text-brand-700' : 'border-gray-200 bg-gray-50 text-gray-700 hover:bg-gray-100'}`}
                        >
                          Adv →
                        </button>
                      )}
                      <button
                        onClick={() => handleAdvanceClick(runnerId!, base, 4)}
                        className={`px-2 py-1 text-xs font-medium rounded border transition-colors ${isPendingThis && pendingAdvance?.toBase === 4 ? 'border-brand-400 bg-brand-50 text-brand-700' : 'border-gray-200 bg-gray-50 text-gray-700 hover:bg-gray-100'}`}
                      >
                        Score
                      </button>
                    </div>

                    {/* CS / Pickoff fielding sequence picker — shown inline for this runner */}
                    {pendingCSPickoff?.runnerId === runnerId && (
                      <div className="mt-2 ml-7 p-3 bg-gray-50 rounded-lg border border-gray-200">
                        <p className="text-xs font-semibold text-gray-500 mb-2">
                          {pendingCSPickoff.type === 'cs' ? 'Caught Stealing' : 'Pickoff Out'} — Fielding Sequence
                        </p>
                        {csPickoffFieldingSeq.length > 0 && (
                          <p className="text-sm font-bold text-gray-700 mb-2">
                            {formatFieldingSequence(csPickoffFieldingSeq)}
                          </p>
                        )}
                        <div className="grid grid-cols-3 gap-1.5 mb-3">
                          {FIELDING_POSITION_NUMBERS.map(({ number, abbr }) => (
                            <button
                              key={number}
                              onClick={() => setCsPickoffFieldingSeq((prev) => prev.length < 8 ? [...prev, number] : prev)}
                              className="px-2 py-1.5 text-xs font-medium rounded border border-gray-300 bg-white text-gray-700 hover:border-brand-400 hover:text-brand-700 transition-colors"
                            >
                              {number} — {abbr}
                            </button>
                          ))}
                        </div>
                        <div className="flex items-center gap-3">
                          <button
                            onClick={pendingCSPickoff.type === 'cs' ? handleCaughtStealingConfirm : handlePickoffOutConfirm}
                            className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-brand-700 text-white hover:bg-brand-800 transition-colors"
                          >
                            Confirm
                          </button>
                          {csPickoffFieldingSeq.length > 0 && (
                            <button
                              onClick={() => setCsPickoffFieldingSeq((prev) => prev.slice(0, -1))}
                              className="text-xs text-gray-400 hover:text-gray-600"
                            >
                              Undo
                            </button>
                          )}
                          <button
                            onClick={() => { setPendingCSPickoff(null); setCsPickoffFieldingSeq([]); }}
                            className="text-xs text-gray-400 hover:text-gray-600"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Advance reason picker — shown inline when this runner has a pending advance */}
                    {isPendingThis && pendingAdvance && (
                      <div className="mt-2 ml-7 p-3 bg-gray-50 rounded-lg border border-gray-200">
                        {advancePendingReason === 'error' || advancePendingReason === 'overthrow' ? (
                          /* ── Step 2: Fielder who committed the error/overthrow (required) ── */
                          <>
                            <p className="text-xs font-semibold text-gray-500 mb-2">
                              Who made the {advancePendingReason === 'error' ? 'error' : 'overthrow'}?
                            </p>
                            <div className="flex flex-wrap gap-1 mb-3">
                              {[
                                { n: 1, label: 'P' }, { n: 2, label: 'C' }, { n: 3, label: '1B' },
                                { n: 4, label: '2B' }, { n: 5, label: '3B' }, { n: 6, label: 'SS' },
                                { n: 7, label: 'LF' }, { n: 8, label: 'CF' }, { n: 9, label: 'RF' },
                              ].map(({ n, label }) => (
                                <button
                                  key={n}
                                  onClick={() => setAdvanceErrorBy(advanceErrorBy === n ? null : n)}
                                  className={`px-2.5 py-1 text-xs font-medium rounded border transition-colors ${advanceErrorBy === n ? 'bg-brand-600 text-white border-brand-700' : 'bg-white border-gray-300 text-gray-600 hover:border-brand-400'}`}
                                >
                                  {label}
                                </button>
                              ))}
                            </div>
                            <div className="flex items-center gap-3">
                              <button
                                onClick={() => handleRunnerAdvance(
                                  pendingAdvance.runnerId,
                                  pendingAdvance.fromBase,
                                  pendingAdvance.toBase,
                                  advancePendingReason,
                                  advanceErrorBy,
                                  null,
                                )}
                                disabled={advanceErrorBy == null}
                                className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-brand-700 text-white hover:bg-brand-800 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                              >
                                Confirm
                              </button>
                              <button
                                onClick={() => { setAdvancePendingReason(null); setAdvanceErrorBy(null); }}
                                className="text-xs text-gray-400 hover:text-gray-600"
                              >
                                ← Back
                              </button>
                            </div>
                          </>
                        ) : (
                          /* ── Step 1: Reason selection ── */
                          <>
                            <p className="text-xs font-semibold text-gray-500 mb-2">Reason for advance</p>
                            <div className="flex flex-wrap gap-1.5 mb-2">
                              {([
                                { label: 'On Play',    value: 'on_play' },
                                { label: 'Overthrow',  value: 'overthrow' },
                                { label: 'Error',      value: 'error' },
                                { label: 'Wild Pitch', value: 'wild_pitch' },
                                { label: 'Passed Ball',value: 'passed_ball' },
                                { label: 'Balk',       value: 'balk' },
                                { label: 'Voluntary',  value: 'voluntary' },
                              ] as const).map(({ label, value }) => {
                                const needsFielder = value === 'error' || value === 'overthrow';
                                const lastInPlayEvent = value === 'on_play'
                                  ? [...effectiveEventRows].reverse().find(
                                      (e) => (e.event_type as string) === 'pitch_thrown' &&
                                        ((e.payload as Record<string, unknown>)?.outcome as string) === 'in_play'
                                    )
                                  : null;
                                return (
                                  <button
                                    key={value}
                                    onClick={() => {
                                      if (needsFielder) {
                                        setAdvancePendingReason(value);
                                        setAdvanceErrorBy(null);
                                      } else {
                                        handleRunnerAdvance(
                                          pendingAdvance.runnerId,
                                          pendingAdvance.fromBase,
                                          pendingAdvance.toBase,
                                          value,
                                          null,
                                          lastInPlayEvent ? (lastInPlayEvent.id as string) : null,
                                        );
                                      }
                                    }}
                                    className="px-2.5 py-1 text-xs font-medium rounded border border-gray-300 bg-white text-gray-700 hover:border-brand-400 hover:text-brand-700 transition-colors"
                                  >
                                    {label}
                                  </button>
                                );
                              })}
                            </div>
                            <button
                              onClick={() => { setPendingAdvance(null); setAdvancePendingReason(null); }}
                              className="text-xs text-gray-400 hover:text-gray-600"
                            >
                              Cancel
                            </button>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Rundown button */}
            {!showRundown && (
              <button
                onClick={() => setShowRundown(true)}
                className="mt-3 text-xs text-gray-400 hover:text-gray-600"
              >
                Rundown…
              </button>
            )}

            {/* Rundown panel */}
            {showRundown && (
              <div className="mt-3 p-3 bg-gray-50 rounded-lg border border-gray-200 space-y-3">
                <p className="text-xs font-semibold text-gray-600">Rundown</p>

                {/* Runner selector */}
                <div>
                  <p className="text-[10px] text-gray-400 mb-1 uppercase tracking-wide">Runner</p>
                  <div className="flex gap-1.5 flex-wrap">
                    {(
                      [
                        { base: 1 as const, id: gameState.runnersOnBase.first },
                        { base: 2 as const, id: gameState.runnersOnBase.second },
                        { base: 3 as const, id: gameState.runnersOnBase.third },
                      ]
                    ).filter((b) => b.id).map(({ base, id }) => (
                      <button
                        key={base}
                        onClick={() => setRundownRunnerId(id!)}
                        className={`px-2.5 py-1 text-xs rounded border transition-colors ${rundownRunnerId === id ? 'bg-brand-600 text-white border-brand-700' : 'bg-white border-gray-300 text-gray-700 hover:border-brand-400'}`}
                      >
                        {playerName(id!)} ({base === 1 ? '1st' : base === 2 ? '2nd' : '3rd'})
                      </button>
                    ))}
                  </div>
                </div>

                {/* Throw sequence builder */}
                <div>
                  <p className="text-[10px] text-gray-400 mb-1 uppercase tracking-wide">
                    Throw sequence{rundownThrowSeq.length > 0 && `: ${rundownThrowSeq.map((n) => ['P','C','1B','2B','3B','SS','LF','CF','RF'][n - 1]).join(' → ')}`}
                  </p>
                  <div className="flex flex-wrap gap-1 mb-1">
                    {[
                      { n: 1, label: 'P' }, { n: 2, label: 'C' }, { n: 3, label: '1B' },
                      { n: 4, label: '2B' }, { n: 5, label: '3B' }, { n: 6, label: 'SS' },
                      { n: 7, label: 'LF' }, { n: 8, label: 'CF' }, { n: 9, label: 'RF' },
                    ].map(({ n, label }) => (
                      <button
                        key={n}
                        onClick={() => setRundownThrowSeq((s) => [...s, n])}
                        className="px-2 py-0.5 text-xs rounded border bg-white border-gray-300 text-gray-700 hover:border-brand-400 transition-colors"
                      >
                        {label}
                      </button>
                    ))}
                    {rundownThrowSeq.length > 0 && (
                      <button
                        onClick={() => setRundownThrowSeq((s) => s.slice(0, -1))}
                        className="px-2 py-0.5 text-xs rounded border bg-red-50 border-red-200 text-red-600 hover:bg-red-100 transition-colors"
                      >
                        ← Undo
                      </button>
                    )}
                  </div>
                </div>

                {/* Outcome */}
                <div>
                  <p className="text-[10px] text-gray-400 mb-1 uppercase tracking-wide">Outcome</p>
                  <div className="flex gap-2">
                    <button
                      onClick={() => { setRundownOutcome('out'); setRundownSafeBase(null); }}
                      className={`px-3 py-1 text-xs font-medium rounded border transition-colors ${rundownOutcome === 'out' ? 'bg-red-600 text-white border-red-700' : 'bg-white border-gray-300 text-gray-700 hover:border-red-400'}`}
                    >
                      Out
                    </button>
                    <button
                      onClick={() => setRundownOutcome('safe')}
                      className={`px-3 py-1 text-xs font-medium rounded border transition-colors ${rundownOutcome === 'safe' ? 'bg-green-600 text-white border-green-700' : 'bg-white border-gray-300 text-gray-700 hover:border-green-400'}`}
                    >
                      Safe
                    </button>
                  </div>
                </div>

                {/* Safe at base */}
                {rundownOutcome === 'safe' && (
                  <div>
                    <p className="text-[10px] text-gray-400 mb-1 uppercase tracking-wide">Safe at</p>
                    <div className="flex gap-1.5">
                      {([1, 2, 3] as const).map((b) => (
                        <button
                          key={b}
                          onClick={() => setRundownSafeBase(b)}
                          className={`px-2.5 py-1 text-xs rounded border transition-colors ${rundownSafeBase === b ? 'bg-brand-600 text-white border-brand-700' : 'bg-white border-gray-300 text-gray-700 hover:border-brand-400'}`}
                        >
                          {b === 1 ? '1st' : b === 2 ? '2nd' : '3rd'}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="flex gap-3">
                  <button
                    onClick={handleRundown}
                    disabled={!rundownRunnerId || !rundownOutcome || (rundownOutcome === 'safe' && !rundownSafeBase)}
                    className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-gray-900 text-white hover:bg-gray-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                  >
                    Record Rundown
                  </button>
                  <button
                    onClick={() => { setShowRundown(false); setRundownRunnerId(''); setRundownThrowSeq([]); setRundownOutcome(null); setRundownSafeBase(null); }}
                    className="text-xs text-gray-400 hover:text-gray-600"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ── Pitching Change ────────────────────────────────────── */}
        {isCoach && !showPitchingChange && (
          <button
            onClick={() => setShowPitchingChange(true)}
            className="w-full text-sm text-gray-500 hover:text-gray-700 py-2"
          >
            Pitching change…
          </button>
        )}
        {isCoach && showPitchingChange && (
          <div className="bg-white rounded-xl border border-gray-200 p-4">
            {(() => {
              // Show the defensive team's pitchers: our team when opponent bats, opponent when we bat
              const isOpponentPitching = !isOpponentBatting;
              const pitcherPool = isOpponentPitching
                ? (opponentRoster ?? localOpponentLineup.map((e) => e.player))
                : (teamRoster ?? lineup.map((e) => e.player));
              return (
                <>
                  <p className="text-sm font-semibold text-gray-700 mb-3">
                    New pitcher — {isOpponentPitching ? 'Opponent' : 'Our Team'}
                  </p>
                  <div className="space-y-1">
                    {pitcherPool
                      .filter((p): p is typeof p & { id: string } => p.id !== null && p.id !== activePitcherId)
                      .map((pitcher) => (
                        <button
                          key={pitcher.id}
                          onClick={() => handlePitchingChange(pitcher.id, isOpponentPitching)}
                          className="w-full text-left px-3 py-2 text-sm rounded-lg hover:bg-gray-50 transition-colors"
                        >
                          {pitcher.lastName}, {pitcher.firstName}
                          {pitcher.jerseyNumber != null && (
                            <span className="text-gray-400 ml-1">#{pitcher.jerseyNumber}</span>
                          )}
                        </button>
                      ))}
                  </div>
                </>
              );
            })()}
            <button
              onClick={() => setShowPitchingChange(false)}
              className="mt-2 text-xs text-gray-400 hover:text-gray-600"
            >
              Cancel
            </button>
          </div>
        )}

        {/* ── Substitution ───────────────────────────────────────────── */}
        {isCoach && !showSubstitution && (
          <button
            onClick={() => {
              setShowSubstitution(true);
              // Default to the team currently on defense
              setSubTeam(isOpponentBatting ? 'us' : 'opponent');
              setSubType(null);
              setSubOutPlayerId('');
              setSubInPlayerId('');
              setSubRunnerBase(null);
              setSubNewPosition('');
            }}
            className="w-full text-sm text-gray-500 hover:text-gray-700 py-2"
          >
            Substitution…
          </button>
        )}

        {isCoach && !isDemo && (settings.lineup.allowMidGameExtension || settings.lineup.allowMidGameContraction) && (
          <section className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 space-y-3">
            <div>
              <p className="text-sm font-semibold text-emerald-950">Batting order changes</p>
              <p className="mt-1 text-xs text-emerald-800">
                {isBetweenPAs ? 'Changes take effect before the next plate appearance.' : 'Finish the current plate appearance before changing the batting order.'}
              </p>
            </div>

            {effectiveEventRows
              .filter((row) => {
                const payload = (row.payload ?? {}) as Record<string, unknown>;
                return row.event_type === EventType.SUBSTITUTION &&
                  (payload.substitutionType === SubstitutionType.LINEUP_EXTENSION ||
                    payload.substitutionType === SubstitutionType.LINEUP_CONTRACTION);
              })
              .slice(-4)
              .reverse()
              .map((row) => {
                const payload = (row.payload ?? {}) as Record<string, unknown>;
                const isOpponent = Boolean(payload.isOpponentSubstitution);
                const roster = isOpponent ? (opponentRoster ?? []) : (teamRoster ?? []);
                const playerId = String(
                  payload.substitutionType === SubstitutionType.LINEUP_EXTENSION
                    ? payload.inPlayerId ?? ''
                    : payload.outPlayerId ?? '',
                );
                const player = roster.find((entry) => entry.id === playerId);
                const name = player ? `${player.firstName} ${player.lastName}` : `Player ${playerId.slice(0, 8)}`;
                const position = Number(payload.removedBattingOrderPosition ?? payload.battingOrderPosition);
                const description = payload.substitutionType === SubstitutionType.LINEUP_EXTENSION
                  ? `Added ${name} to slot ${position}`
                  : `Dropped ${name} from slot ${position}`;
                return (
                  <p key={String(row.id)} className="text-xs text-emerald-900">
                    {isOpponent ? 'Opponent' : 'Our team'}: {description}
                  </p>
                );
              })}

            <label className="block text-xs font-medium text-emerald-950">
              Lineup
              <select
                value={lineupAdjustmentSide}
                onChange={(event) => {
                  setLineupAdjustmentSide(event.target.value as 'us' | 'opponent');
                  setNewLineupBatterId('');
                  setLineupSlotToRemove('');
                }}
                className="mt-1 block w-full rounded-lg border border-emerald-300 bg-white px-3 py-2 text-sm text-gray-900"
              >
                <option value="us">Our team ({activeTeamOrder.slots.length} active slots)</option>
                <option value="opponent">Opponent ({activeOpponentOrder.slots.length} active slots)</option>
              </select>
            </label>

            {settings.lineup.allowMidGameExtension && (
              <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
                <select
                  aria-label="Batter to add to the end of the order"
                  value={newLineupBatterId}
                  onChange={(event) => setNewLineupBatterId(event.target.value)}
                  className="w-full rounded-lg border border-emerald-300 bg-white px-3 py-2 text-sm text-gray-900"
                >
                  <option value="">Add a roster player to the end of the order…</option>
                  {extensionCandidates.map((player) => (
                    <option key={player.id ?? ''} value={player.id ?? ''}>
                      {player.lastName}, {player.firstName}{player.jerseyNumber != null ? ` #${player.jerseyNumber}` : ''}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={handleExtendLineup}
                  disabled={!newLineupBatterId || !canExtendSelectedLineup}
                  className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Add batter
                </button>
                {!isBetweenPAs && <p className="text-xs text-amber-800 sm:col-span-2">Lineup expansion is disabled until this plate appearance ends.</p>}
                {isBetweenPAs && adjustmentSlots.length >= settings.lineup.maxBatters && <p className="text-xs text-amber-800 sm:col-span-2">This lineup has reached its {settings.lineup.maxBatters}-batter limit.</p>}
                {isBetweenPAs && adjustmentSlots.length < settings.lineup.maxBatters && extensionCandidates.length === 0 && <p className="text-xs text-gray-600 sm:col-span-2">No eligible roster players remain to add.</p>}
              </div>
            )}

            {settings.lineup.allowMidGameContraction && (
              <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
                <select
                  aria-label="Batter to drop from the order"
                  value={lineupSlotToRemove}
                  onChange={(event) => setLineupSlotToRemove(event.target.value)}
                  className="w-full rounded-lg border border-emerald-300 bg-white px-3 py-2 text-sm text-gray-900"
                >
                  <option value="">Choose a batter to drop…</option>
                  {adjustmentSlots.map((slot) => {
                    const runnerIds = Object.values(gameState.runnersOnBase).filter((id): id is string => id !== null);
                    const reason = adjustmentSlots.length <= 1
                      ? 'at least one batter must remain'
                      : validateLineupContraction({
                          slot,
                          settings,
                          runnersOnBase: runnerIds,
                          betweenPlateAppearances: isBetweenPAs,
                        });
                    return (
                      <option key={slot.battingOrder} value={`${lineupAdjustmentSide}:${slot.battingOrder}`} disabled={!!reason}>
                        {slot.player.lastName}, {slot.player.firstName} · slot {slot.battingOrder}{reason ? ` — ${reason}` : ''}
                      </option>
                    );
                  })}
                </select>
                <button
                  type="button"
                  onClick={handleContractLineup}
                  disabled={!selectedRemovalSlot || !!selectedRemovalError}
                  className="rounded-lg border border-emerald-700 px-4 py-2 text-sm font-semibold text-emerald-900 hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Drop batter
                </button>
                {selectedRemovalSlot && selectedRemovalError && <p className="text-xs text-amber-800 sm:col-span-2">{selectedRemovalError}</p>}
                {adjustmentSlots.length <= 1 && <p className="text-xs text-amber-800 sm:col-span-2">At least one batter must remain in the lineup.</p>}
                <p className="text-xs text-emerald-800 sm:col-span-2">
                  A dropped batter is out of the order for the rest of the game; no sub is needed. If the order falls below 9, his spot comes up after the last batter and you choose whether to take an automatic out.
                </p>
              </div>
            )}
          </section>
        )}

        {isCoach && showSubstitution && (
          <div className="bg-white rounded-xl border border-gray-200 p-4 space-y-4">
            <p className="text-sm font-semibold text-gray-700">Substitution</p>

            {/* Team selector */}
            <div className="flex gap-2">
              {(['us', 'opponent'] as const).map((t) => (
                <button
                  key={t}
                  onClick={() => { setSubTeam(t); setSubOutPlayerId(''); setSubInPlayerId(''); }}
                  className={`flex-1 py-1.5 text-xs font-semibold rounded-lg border transition-colors ${subTeam === t ? 'bg-brand-600 text-white border-brand-700' : 'border-gray-300 text-gray-600 bg-white hover:border-brand-400'}`}
                >
                  {t === 'us' ? 'Our Team' : 'Opponent'}
                </button>
              ))}
            </div>

            {/* Substitution type */}
            <div>
              <p className="text-xs text-gray-400 uppercase tracking-wide mb-1.5">Type</p>
              <div className="flex gap-2 flex-wrap">
                {([
                  { value: 'pinch_hitter',    label: 'Pinch Hitter' },
                  { value: 'pinch_runner',    label: 'Pinch Runner' },
                  { value: 'defensive',       label: 'Defensive' },
                  { value: 'position_change', label: 'Position Change' },
                ] as const).map(({ value, label }) => (
                  <button
                    key={value}
                    onClick={() => setSubType(value)}
                    className={`px-3 py-1 text-xs font-medium rounded border transition-colors ${subType === value ? 'bg-brand-600 text-white border-brand-700' : 'bg-white border-gray-300 text-gray-600 hover:border-brand-400'}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {subType && (() => {
              const isOpp = subTeam === 'opponent';
              const currentRoster: { id: string; firstName: string; lastName: string; jerseyNumber: number | string | null }[] =
                isOpp
                  ? (opponentRoster ?? [])
                  : (teamRoster ?? lineup.map((l) => l.player).filter((p): p is typeof p & { id: string } => p.id !== null));
              const currentLineupIds = subLineupIds;

              const showDiamond = subType === 'defensive' || subType === 'position_change';
              const defensiveLineup = showDiamond
                ? deriveDefensiveLineup(
                    isOpp ? localOpponentLineup : lineup,
                    currentRoster,
                    effectiveEventRows.map((r) => ({
                      event_type: r.event_type as string,
                      payload: (r.payload ?? null) as Record<string, unknown> | null,
                    })),
                    isOpp,
                  )
                : null;

              return (
                <>
                  {defensiveLineup && (
                    <DefensiveDiamond
                      lineup={defensiveLineup}
                      teamLabel={isOpp ? 'Opponent' : 'Our Team'}
                    />
                  )}
                  {subType === 'position_change' ? (
                    <>
                      {/* Position change: single player selector (must be in lineup) */}
                      <div>
                        <p className="text-xs text-gray-400 uppercase tracking-wide mb-1.5">Player</p>
                        <select
                          value={subOutPlayerId}
                          onChange={(e) => setSubOutPlayerId(e.target.value)}
                          className="w-full text-sm border border-gray-300 rounded-lg px-3 py-1.5 focus:outline-none focus:border-brand-400"
                        >
                          <option value="">Select player…</option>
                          {currentRoster
                            .filter((p) => currentLineupIds.has(p.id))
                            .map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.lastName}, {p.firstName}{p.jerseyNumber != null ? ` #${p.jerseyNumber}` : ''}
                              </option>
                            ))}
                        </select>
                      </div>

                      {/* New position — required for position change */}
                      <div>
                        <p className="text-xs text-gray-400 uppercase tracking-wide mb-1.5">New position</p>
                        <select
                          value={subNewPosition}
                          onChange={(e) => setSubNewPosition(e.target.value)}
                          className="w-full text-sm border border-gray-300 rounded-lg px-3 py-1.5 focus:outline-none focus:border-brand-400"
                        >
                          <option value="">Select…</option>
                          {['P','C','1B','2B','3B','SS','LF','CF','RF','DH'].map((pos) => (
                            <option key={pos} value={pos}>{pos}</option>
                          ))}
                        </select>
                      </div>
                    </>
                  ) : (
                    <>
                      {/* Player OUT */}
                      <div>
                        <p className="text-xs text-gray-400 uppercase tracking-wide mb-1.5">Out (leaving game)</p>
                        <select
                          value={subOutPlayerId}
                          onChange={(e) => setSubOutPlayerId(e.target.value)}
                          className="w-full text-sm border border-gray-300 rounded-lg px-3 py-1.5 focus:outline-none focus:border-brand-400"
                        >
                          <option value="">Select player…</option>
                          {currentRoster
                            .filter((p) => currentLineupIds.has(p.id))
                            .map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.lastName}, {p.firstName}{p.jerseyNumber != null ? ` #${p.jerseyNumber}` : ''}
                              </option>
                            ))}
                        </select>
                      </div>

                      {/* Player IN */}
                      <div>
                        <p className="text-xs text-gray-400 uppercase tracking-wide mb-1.5">In (entering game)</p>
                        <select
                          value={subInPlayerId}
                          onChange={(e) => setSubInPlayerId(e.target.value)}
                          className="w-full text-sm border border-gray-300 rounded-lg px-3 py-1.5 focus:outline-none focus:border-brand-400"
                        >
                          <option value="">Select player…</option>
                          {currentRoster
                            .filter((p) => !incomingSubstituteRefusal(p.id, subLineupIds, subDroppedIds))
                            .map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.lastName}, {p.firstName}{p.jerseyNumber != null ? ` #${p.jerseyNumber}` : ''}
                              </option>
                            ))}
                        </select>
                      </div>

                      {/* Runner base — for pinch runner */}
                      {subType === 'pinch_runner' && (
                        <div>
                          <p className="text-xs text-gray-400 uppercase tracking-wide mb-1.5">Runner placed at</p>
                          <div className="flex gap-2">
                            {([1, 2, 3] as const).map((b) => (
                              <button
                                key={b}
                                onClick={() => setSubRunnerBase(b)}
                                className={`px-3 py-1 text-xs rounded border transition-colors ${subRunnerBase === b ? 'bg-brand-600 text-white border-brand-700' : 'bg-white border-gray-300 text-gray-600 hover:border-brand-400'}`}
                              >
                                {b === 1 ? '1st' : b === 2 ? '2nd' : '3rd'}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* New position — for defensive sub */}
                      {subType === 'defensive' && (
                        <div>
                          <p className="text-xs text-gray-400 uppercase tracking-wide mb-1.5">New position (optional)</p>
                          <select
                            value={subNewPosition}
                            onChange={(e) => setSubNewPosition(e.target.value)}
                            className="w-full text-sm border border-gray-300 rounded-lg px-3 py-1.5 focus:outline-none focus:border-brand-400"
                          >
                            <option value="">Select…</option>
                            {['P','C','1B','2B','3B','SS','LF','CF','RF','DH'].map((pos) => (
                              <option key={pos} value={pos}>{pos}</option>
                            ))}
                          </select>
                        </div>
                      )}
                    </>
                  )}
                </>
              );
            })()}

            <div className="flex gap-3 pt-1">
              <button
                onClick={handleSubstitution}
                disabled={
                  !subOutPlayerId ||
                  !subType ||
                  (subType === 'position_change' ? !subNewPosition : !subInPlayerId)
                }
                className="px-4 py-1.5 text-xs font-semibold rounded-lg bg-gray-900 text-white hover:bg-gray-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
              >
                Record Substitution
              </button>
              <button
                onClick={() => setShowSubstitution(false)}
                className="text-xs text-gray-400 hover:text-gray-600"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {/* ── League-rule advisories ──────────────────────────────── */}
        {isCoach && !isDemo && (gameEndDecision || runCapReached || ghostRunnerBase) && (
          <div className="border-t border-gray-200 pt-4 space-y-2">
            {gameEndDecision && (
              <div className="bg-amber-50 border border-amber-200 rounded-lg px-4 py-3 text-sm text-amber-800">
                <strong>End game?</strong> {gameEndDecision.message}
              </div>
            )}
            {runCapReached && (
              <div className="bg-blue-50 border border-blue-200 rounded-lg px-4 py-3 text-sm text-blue-800">
                <strong>Run cap reached</strong> for this half-inning. Switch sides
                via the Inning Change control.
              </div>
            )}
            {ghostRunnerBase && (
              <div className="bg-purple-50 border border-purple-200 rounded-lg px-4 py-3 text-sm text-purple-800">
                <strong>Ghost runner</strong> — place a runner on{' '}
                {ghostRunnerBase === 1 ? '1st' : ghostRunnerBase === 2 ? '2nd' : '3rd'} via
                Substitution → Pinch Runner before the first pitch of this half-inning
                (league tiebreaker rule).
              </div>
            )}
          </div>
        )}

        {/* ── End Game / Demo exit ────────────────────────────────── */}
        {isCoach && (
          <div className="border-t border-gray-200 pt-4">
            {isDemo ? (
              <div className="flex items-center gap-3">
                <button
                  onClick={handleReset}
                  className="text-sm bg-amber-100 text-amber-800 hover:bg-amber-200 px-4 py-2 rounded-lg font-medium transition-colors"
                >
                  Reset Game
                </button>
                <Link
                  href={backHref ?? '/games'}
                  className="text-sm text-gray-500 hover:text-gray-700"
                >
                  Exit Demo
                </Link>
              </div>
            ) : (
              <form action={endGameFormAction}>
                <input type="hidden" name="gameId" value={game.id} />
                <input type="hidden" name="homeScore" value={String(gameState.homeScore)} />
                <input type="hidden" name="awayScore" value={String(gameState.awayScore)} />
                <input type="hidden" name="inning" value={String(gameState.inning)} />
                <input type="hidden" name="isTopOfInning" value={String(gameState.isTopOfInning)} />
                {endGameError && (
                  <p className="text-sm text-red-600 mb-2">{endGameError}</p>
                )}
                <EndGameButton />
              </form>
            )}
          </div>
        )}

        {/* Read-only notice for non-coaches */}
        {!isCoach && (
          <div className="bg-blue-50 border border-blue-200 rounded-xl p-4 text-sm text-blue-700 text-center">
            Live scoring in progress — updates appear automatically.
          </div>
        )}
          </section>
        </div>
      </div>

      {/* ── Spray Chart Modal ─────────────────────────────────── */}
      {showSprayChart && trackingConfig.sprayChart && !isOpponentBatting && currentBatter && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4"
          onClick={() => setShowSprayChart(false)}
        >
          <div
            className="bg-white rounded-2xl w-full max-w-sm shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 pt-4 pb-2 border-b border-gray-100">
              <div>
                <p className="font-semibold text-gray-900 text-sm">
                  {currentBatter.player.firstName} {currentBatter.player.lastName}
                  {currentBatter.player.jerseyNumber != null ? ` #${currentBatter.player.jerseyNumber}` : ''}
                </p>
                <p className="text-xs text-gray-400">Batter tendency — {gameState.balls}-{gameState.strikes} count</p>
              </div>
              <button
                onClick={() => setShowSprayChart(false)}
                className="text-gray-400 hover:text-gray-600 p-1 rounded-lg hover:bg-gray-100 transition-colors"
                aria-label="Close spray chart"
              >
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
            <div className="p-5">
              <BatterSprayChart
                allHitPoints={tendencyHitPointsWithCount}
                currentBalls={gameState.balls}
                currentStrikes={gameState.strikes}
              />
            </div>
          </div>
        </div>
      )}

      {/* ── Dropped Third Strike Modal ───────────────────────────── */}
      {showD3KModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4"
          onClick={() => setShowD3KModal(false)}
        >
          <div
            className="bg-white rounded-2xl w-full max-w-md shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 pt-4 pb-2 border-b border-gray-100">
              <p className="font-semibold text-gray-900 text-sm">Third Strike</p>
              <p className="text-xs text-gray-500 mt-0.5">
                Did the catcher catch the third strike, or did it get away?
              </p>
            </div>
            <div className="p-4 flex flex-col gap-2">
              <button
                onClick={() => {
                  setShowD3KModal(false);
                  void handleStrikeout();
                }}
                className="w-full text-left px-4 py-3 rounded-lg border border-brand-200 bg-brand-50 hover:bg-brand-100 transition-colors"
              >
                <div className="text-sm font-semibold text-brand-700">Caught (regular K)</div>
                <div className="text-xs text-brand-600/80 mt-0.5">
                  Catcher caught the third strike — batter is out.
                </div>
              </button>
              <button
                onClick={() => handleDroppedThirdStrike({ outcome: 'thrown_out', fieldingSequence: [2, 3] })}
                className="w-full text-left px-4 py-3 rounded-lg border border-gray-300 bg-gray-50 hover:bg-gray-100 transition-colors"
              >
                <div className="text-sm font-semibold text-gray-800">Batter Out (K 2-3)</div>
                <div className="text-xs text-gray-500 mt-0.5">
                  Catcher dropped it but threw the batter out at first.
                </div>
              </button>
              <button
                onClick={() => handleDroppedThirdStrike({ outcome: 'reached_on_error', errorBy: 2 })}
                className="w-full text-left px-4 py-3 rounded-lg border border-orange-200 bg-orange-50 hover:bg-orange-100 transition-colors"
              >
                <div className="text-sm font-semibold text-orange-700">Safe — Reached on Error (E2)</div>
                <div className="text-xs text-orange-600/80 mt-0.5">
                  Batter reached on the catcher&apos;s error.
                </div>
              </button>
              <button
                onClick={() => handleDroppedThirdStrike({ outcome: 'reached_wild_pitch', isWildPitch: true })}
                className="w-full text-left px-4 py-3 rounded-lg border border-amber-200 bg-amber-50 hover:bg-amber-100 transition-colors"
              >
                <div className="text-sm font-semibold text-amber-700">Safe — Wild Pitch</div>
                <div className="text-xs text-amber-600/80 mt-0.5">
                  Batter reached because the pitch got past the catcher (pitcher&apos;s fault).
                </div>
              </button>
              <button
                onClick={() => handleDroppedThirdStrike({ outcome: 'reached_wild_pitch', isWildPitch: false })}
                className="w-full text-left px-4 py-3 rounded-lg border border-yellow-200 bg-yellow-50 hover:bg-yellow-100 transition-colors"
              >
                <div className="text-sm font-semibold text-yellow-700">Safe — Passed Ball</div>
                <div className="text-xs text-yellow-600/80 mt-0.5">
                  Batter reached because the catcher mishandled a catchable pitch.
                </div>
              </button>
            </div>
            <div className="px-4 pb-4">
              <button
                onClick={() => setShowD3KModal(false)}
                className="w-full py-2 text-sm font-medium text-gray-500 hover:text-gray-700"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {pendingHitRunnerOutcomes && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-end sm:items-center justify-center">
          <div className="bg-white w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl shadow-xl overflow-hidden">
            <div className="px-5 pt-5 pb-3 border-b border-gray-100">
              <h2 className="text-lg font-bold text-gray-900">
                {HIT_TITLE[pendingHitRunnerOutcomes.hitType]} — Runner Outcomes
              </h2>
              <p className="text-sm text-gray-500 mt-1">
                For each runner on base, choose what happened. Default is the standard advance.
              </p>
            </div>
            <div className="px-5 py-4 max-h-96 overflow-y-auto">
              {pendingHitRunnerOutcomes.runners.map(({ runnerId, fromBase }) => {
                const choice = pendingHitRunnerOutcomes.choices[runnerId];
                const kind = choice?.kind ?? 'auto';
                // Standard, the one hold (if any) and each base beyond the
                // standard advance — all from hitRunnerOptions, since the
                // batter takes a base too.
                const options = hitRunnerOptions(fromBase, hitTypeOf(pendingHitRunnerOutcomes.hitType));
                const heldBase = options?.heldBase ?? null;
                const standardLabel = options?.standardBase === 4 ? 'Standard: scores' : `Standard: to ${options?.standardBase}B`;
                const advancedToBase = choice?.kind === 'advanced' ? choice.toBase : null;
                return (
                  <div key={runnerId} className="mb-3 border border-gray-200 rounded-lg p-3">
                    <div className="text-sm font-semibold text-gray-700 mb-2">
                      {playerName(runnerId) || `Runner on ${fromBase === 1 ? '1B' : fromBase === 2 ? '2B' : '3B'}`}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => setRunnerOutcomeChoice(runnerId, { kind: 'auto' })}
                        className={`px-3 py-2 text-xs font-semibold rounded-md ${kind === 'auto' ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'}`}
                      >
                        {standardLabel}
                      </button>
                      {heldBase !== null && (
                        <button
                          type="button"
                          onClick={() => setRunnerOutcomeChoice(runnerId, { kind: 'held', toBase: heldBase })}
                          className={`px-3 py-2 text-xs font-semibold rounded-md ${kind === 'held' ? 'bg-amber-600 text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'}`}
                        >
                          Held at {heldBase}B
                        </button>
                      )}
                      {options?.advancedBases.map((toBase) => (
                        <button
                          key={toBase}
                          type="button"
                          onClick={() => setRunnerOutcomeChoice(runnerId, { kind: 'advanced', toBase })}
                          className={`px-3 py-2 text-xs font-semibold rounded-md ${advancedToBase === toBase ? 'bg-emerald-700 text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'}`}
                        >
                          {toBase === 4 ? 'Advance home' : `Advance to ${toBase}B`}
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() => setRunnerOutcomeChoice(runnerId, { kind: 'thrown_out' })}
                        className={`px-3 py-2 text-xs font-semibold rounded-md ${kind === 'thrown_out' ? 'bg-red-700 text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'}`}
                      >
                        Thrown out advancing
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
            {runnerOutcomesError && (
              <p className="px-5 pt-1 text-sm text-red-700">{runnerOutcomesError}</p>
            )}
            <div className="px-5 pb-5 pt-2 flex gap-2">
              <button
                type="button"
                onClick={cancelHitWithRunnerOutcomes}
                className="flex-1 py-2 text-sm font-medium text-gray-500 hover:text-gray-700 border border-gray-200 rounded-md"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={confirmHitWithRunnerOutcomes}
                disabled={!!runnerOutcomesError}
                className="flex-1 py-2 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:bg-gray-300 disabled:cursor-not-allowed rounded-md"
              >
                Confirm {HIT_TITLE[pendingHitRunnerOutcomes.hitType]}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * The web live-scoring board: pitch/play entry, lineups, and game state.
 * Live scoring and authenticated practice retain their Light island. The public
 * practice page can opt into the visitor's resolved theme.
 */
export function ScoringBoard({
  inheritDemoAppearance = false,
  ...props
}: ComponentProps<typeof ScoringBoardContent> & { inheritDemoAppearance?: boolean }): JSX.Element {
  return (
    <ScorerLightScope inheritAppearance={Boolean(props.isDemo && inheritDemoAppearance)}>
      <ScoringBoardContent {...props} />
    </ScorerLightScope>
  );
}
