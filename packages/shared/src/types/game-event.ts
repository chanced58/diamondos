export enum EventType {
  // Game flow
  GAME_START = 'game_start',
  GAME_END = 'game_end',
  INNING_CHANGE = 'inning_change',

  // Imported from another scorer (GameChanger): summary events, not plays
  IMPORTED_GAME_SUMMARY = 'imported_game_summary',
  IMPORTED_PLAYER_LINE = 'imported_player_line',

  // Pitching
  PITCH_THROWN = 'pitch_thrown',
  PICKOFF_ATTEMPT = 'pickoff_attempt',
  BALK = 'balk',

  // Batting outcomes
  HIT = 'hit',
  OUT = 'out',
  WALK = 'walk',
  HIT_BY_PITCH = 'hit_by_pitch',
  STRIKEOUT = 'strikeout',
  DROPPED_THIRD_STRIKE = 'dropped_third_strike',
  SACRIFICE_BUNT = 'sacrifice_bunt',
  SACRIFICE_FLY = 'sacrifice_fly',
  FIELD_ERROR = 'field_error',
  CATCHER_INTERFERENCE = 'catcher_interference',
  DOUBLE_PLAY = 'double_play',
  TRIPLE_PLAY = 'triple_play',

  // Baserunning
  STOLEN_BASE = 'stolen_base',
  CAUGHT_STEALING = 'caught_stealing',
  BASERUNNER_ADVANCE = 'baserunner_advance',
  BASERUNNER_OUT = 'baserunner_out',
  RUNDOWN = 'rundown',
  SCORE = 'score',

  // Lineup changes
  SUBSTITUTION = 'substitution',
  PITCHING_CHANGE = 'pitching_change',
  /** The batting side passes a turn in its order without a plate appearance:
   *  a skipped batter (who stays in the order), or an empty spot left by a
   *  dropped batter whose automatic out the scorer declined. */
  BATTER_SKIPPED = 'batter_skipped',
  /** An empty spot left by a dropped batter came up and the scorer accepted
   *  the automatic out: an out for the defense, credited to the pitcher's
   *  innings and as the catcher's putout. Not a plate appearance. */
  AUTOMATIC_OUT = 'automatic_out',

  // Corrections
  PITCH_REVERTED = 'pitch_reverted',
  EVENT_VOIDED = 'event_voided',
}

/** Why a baserunner advanced beyond their initial base */
export enum AdvanceReason {
  OVERTHROW  = 'overthrow',
  ERROR      = 'error',
  WILD_PITCH = 'wild_pitch',
  PASSED_BALL = 'passed_ball',
  BALK       = 'balk',
  VOLUNTARY  = 'voluntary',
  ON_PLAY    = 'on_play',
}

/** The type of in-game substitution */
export enum SubstitutionType {
  PINCH_HITTER    = 'pinch_hitter',
  PINCH_RUNNER    = 'pinch_runner',
  DEFENSIVE       = 'defensive',
  POSITION_CHANGE = 'position_change',
  /** Adding a new batter to the end of the order mid-game (late arrival, courtesy player). */
  LINEUP_EXTENSION = 'lineup_extension',
  /** Remove a stable batting slot after its current plate appearance has ended. */
  LINEUP_CONTRACTION = 'lineup_contraction',
  /** Courtesy runner for catcher or pitcher — does not burn a regular sub
   *  (LL/HS rule). Allowed only when the league enables the flag. */
  COURTESY_RUNNER  = 'courtesy_runner',
}

export enum PitchType {
  FASTBALL = 'fastball',
  CURVEBALL = 'curveball',
  SLIDER = 'slider',
  CHANGEUP = 'changeup',
  SINKER = 'sinker',
  CUTTER = 'cutter',
  SPLITTER = 'splitter',
  KNUCKLEBALL = 'knuckleball',
  OTHER = 'other',
}

export enum PitchOutcome {
  CALLED_STRIKE = 'called_strike',
  SWINGING_STRIKE = 'swinging_strike',
  BALL = 'ball',
  FOUL = 'foul',
  FOUL_TIP = 'foul_tip',
  IN_PLAY = 'in_play',
  HIT_BY_PITCH = 'hit_by_pitch',
  INTENTIONAL_BALL = 'intentional_ball',
}

export enum HitType {
  SINGLE = 'single',
  DOUBLE = 'double',
  TRIPLE = 'triple',
  HOME_RUN = 'home_run',
  GROUND_BALL = 'ground_ball',
  FLY_BALL = 'fly_ball',
  LINE_DRIVE = 'line_drive',
  POP_UP = 'pop_up',
}

/** Batted-ball trajectory — independent of hit/out outcome */
export enum HitTrajectory {
  GROUND_BALL = 'ground_ball',
  LINE_DRIVE  = 'line_drive',
  FLY_BALL    = 'fly_ball',
}

// Discriminated union payloads by event type
//
// Player ID conventions:
//   pitcherId / batterId         — references players.id  (the platform team's players)
//   opponentPitcherId / opponentBatterId — references opponent_players.id
//
// Exactly one of (pitcherId, opponentPitcherId) and one of (batterId, opponentBatterId)
// should be set per event based on which half-inning is active.
// Both platform and opponent fields are optional so the type enforces no implicit assumptions.

export interface PitchThrownPayload {
  pitcherId?: string;
  batterId?: string;
  /** Set when an opponent_player is pitching instead of a platform player. */
  opponentPitcherId?: string;
  /** Set when an opponent_player is batting instead of a platform player. */
  opponentBatterId?: string;
  pitchType?: PitchType;
  outcome: PitchOutcome;
  velocity?: number;
  // Strike zone location (1-9 grid, 0 = ball)
  zoneLocation?: number;
  isWildPitch?: boolean;
  isPassedBall?: boolean;
  // ─── Sensor metrics (Tier 5) ─────────────────────────────────────────────
  // Populated when a connected sensor (Rapsodo, TrackMan, etc.) supplies the
  // reading alongside the pitch. All optional — existing events without
  // sensor data remain valid.
  /** Revolutions per minute. */
  spinRate?: number;
  /** Off-the-bat exit velocity, mph. Only set when the pitch is put in play. */
  exitVelocity?: number;
  /** Launch angle in degrees. Only set when the pitch is put in play. */
  launchAngle?: number;
  /** Horizontal break in inches (positive = arm-side for a RHP). */
  pitchBreakHorizontal?: number;
  /** Vertical break in inches (positive = rise vs gravity-only reference). */
  pitchBreakVertical?: number;
  /** Pitcher's release extension in feet toward the plate. */
  extension?: number;
}

export interface HitPayload {
  batterId?: string;
  pitcherId?: string;
  /** Set when an opponent_player is batting. */
  opponentBatterId?: string;
  /** Set when an opponent_player is pitching. */
  opponentPitcherId?: string;
  hitType: HitType;
  trajectory?: HitTrajectory;
  // Spray chart coordinates: 0-1 normalized; home plate is (0.5, 0), the deep centre wall is sprayY 1
  sprayX?: number;
  sprayY?: number;
  /**
   * Position numbers; element 0 is the fielder who first touched the ball.
   * On a hit this credits nothing — fielding-stats reads fieldingSequence
   * only for outs — it records who fielded it.
   */
  fieldingSequence?: number[];
  rbis?: number;
  /** The scorer's answer to "Hard hit ball?". Absent when unanswered. */
  hardHit?: boolean;
  /**
   * True when the batter reached base on a fielder's choice rather than
   * a true safe hit. The PA + AB are still counted, but statisticians
   * must not credit this as a hit (batting-stats, opponent-batting-stats)
   * nor as a hit allowed (pitching-stats). The forced runner is removed
   * via a preceding BASERUNNER_OUT event.
   */
  fieldersChoice?: boolean;
}

export interface OutPayload {
  batterId?: string;
  pitcherId?: string;
  /** Set when an opponent_player is batting. */
  opponentBatterId?: string;
  /** Set when an opponent_player is pitching. */
  opponentPitcherId?: string;
  outType: 'groundout' | 'flyout' | 'lineout' | 'popout' | 'strikeout' | 'other';
  trajectory?: HitTrajectory;
  // Spray chart coordinates: 0-1 normalized; home plate is (0.5, 0), the deep centre wall is sprayY 1
  sprayX?: number;
  sprayY?: number;
  fieldedBy?: string; // position abbreviation
  /** Defensive play sequence as position numbers, e.g. [6, 3] for SS-to-1B. Max 5 steps. */
  fieldingSequence?: number[];
  /** Position number of the fielder charged with the error (1-9). Set on FIELD_ERROR events only. */
  errorBy?: number;
  /** The scorer's answer to "Hard hit ball?". Absent when unanswered. */
  hardHit?: boolean;
}

/** Payload for SACRIFICE_FLY and SACRIFICE_BUNT events. All fields optional;
 *  fast-path top-level buttons emit just batterId+pitcherId, while the
 *  in-play "Out → was this a sacrifice?" follow-up carries the trajectory
 *  the scorer initially identified plus any spray / fielding context that
 *  was already captured before re-classifying the play. */
export interface SacrificePayload {
  batterId?: string;
  pitcherId?: string;
  opponentBatterId?: string;
  opponentPitcherId?: string;
  trajectory?: HitTrajectory;
  sprayX?: number;
  sprayY?: number;
  fieldingSequence?: number[];
  /** The scorer's answer to "Hard hit ball?". Absent when unanswered. */
  hardHit?: boolean;
}

export interface SubstitutionPayload {
  inPlayerId?: string;
  /** Optional: the slot may have had no known occupant yet (initial lineup setup). */
  outPlayerId?: string;
  /** Set when the substitution involves opponent_players. */
  isOpponentSubstitution?: boolean;
  substitutionType?: SubstitutionType;
  newPosition?: string;
  battingOrderPosition?: number;
  /** Stable batting slot removed by a LINEUP_CONTRACTION event. */
  removedBattingOrderPosition?: number;
  /** For pinch runners: which base the incoming runner is placed on (1 | 2 | 3). */
  runnerBase?: 1 | 2 | 3;
}

/**
 * BATTER_SKIPPED. Exactly one of `battingOrderPosition` (a skipped batter)
 * or `vacancyIndex` (a passed empty spot) is set. The side is the one
 * batting in the event's half-inning.
 */
export interface BatterSkippedPayload {
  /** Stable batting slot of the skipped batter. */
  battingOrderPosition?: number;
  skippedPlayerId?: string;
  /** 0-based empty spot (after the last active batter) that was passed. */
  vacancyIndex?: number;
}

/** AUTOMATIC_OUT: the out recorded for an empty spot in the batting order. */
export interface AutomaticOutPayload {
  /** 0-based empty spot (after the last active batter) the out was for. */
  vacancyIndex: number;
  /** Our pitcher when we are fielding. */
  pitcherId?: string;
  /** Their pitcher when they are fielding. */
  opponentPitcherId?: string;
  /** Always [2]: the catcher records the putout. */
  fieldingSequence: number[];
}

export interface PitchingChangePayload {
  newPitcherId: string;
  /** Optional: may be unset when replacing a not-yet-identified starter. */
  outgoingPitcherId?: string;
  /** Set when the pitching change involves opponent_players. */
  isOpponentChange?: boolean;
}

export interface ScorePayload {
  scoringPlayerId: string;
  /** Set when the scoring player is an opponent_player. */
  isOpponentScore?: boolean;
  rbis: number;
  /**
   * The play this run belongs to, when it came from a runner outcome on that
   * play (a runner advancing home beyond the standard advance on a hit). Lets
   * voiding the play also void the run. Runner-override logic in the engine
   * and stats reads relatedEventId only on BASERUNNER_OUT / BASERUNNER_ADVANCE,
   * so a linked SCORE changes nothing there.
   */
  relatedEventId?: string;
}

/** Payload for STOLEN_BASE, BASERUNNER_ADVANCE, and CAUGHT_STEALING events */
export interface BaserunnerMovePayload {
  runnerId: string;
  /** Set when the runner is an opponent_player. */
  isOpponentRunner?: boolean;
  fromBase: 1 | 2 | 3;
  /** 4 = home plate / scored. 1 only for a runner held at 1st on a sac bunt. */
  toBase: 1 | 2 | 3 | 4;
  /** Why the runner advanced (for BASERUNNER_ADVANCE events). */
  reason?: AdvanceReason;
  /** Fielder position number responsible for the error (1-9), when reason is error or overthrow. */
  errorBy?: number;
  /** ID of the associated pitch/hit/play event (used when reason is on_play). */
  relatedEventId?: string;
  /** Defensive play sequence as position numbers, e.g. [2, 6] for C-to-SS on a caught stealing. */
  fieldingSequence?: number[];
  /**
   * An advance home (toBase 4) that crossed after the third out of a time
   * play (OBR 5.08(a)): no run, so no SCORE accompanies it. It only takes
   * the runner off his base.
   */
  afterThirdOut?: boolean;
}

/** Payload for PICKOFF_ATTEMPT events.
 *  `outcome` is optional for backward compatibility with older events that omitted it;
 *  consumers should treat an absent outcome as 'safe' (no state change). */
export interface PickoffPayload {
  runnerId: string;
  /** Set when the runner is an opponent_player. */
  isOpponentRunner?: boolean;
  base: 1 | 2 | 3;
  /** Optional: the pitcher may not yet be identified (pre-lineup). */
  pitcherId?: string;
  /** Defensive play sequence as position numbers, e.g. [1, 3] for P-to-1B. */
  fieldingSequence?: number[];
  outcome?: 'safe' | 'out';
}

/** Payload for RUNDOWN events — discriminated union enforces safeAtBase when outcome is 'safe' */
export type RundownPayload = {
  runnerId: string;
  /** Set when the runner is an opponent_player. */
  isOpponentRunner?: boolean;
  startBase: 1 | 2 | 3;
  /** Ordered list of fielder position numbers involved in the rundown throws (max 10). */
  throwSequence: number[];
} & (
  | { outcome: 'out'; safeAtBase?: never }
  | { outcome: 'safe'; safeAtBase: 1 | 2 | 3 }
);

export type DroppedThirdStrikeOutcome = 'thrown_out' | 'reached_on_error' | 'reached_wild_pitch';

export interface DroppedThirdStrikePayload {
  batterId?: string;
  pitcherId?: string;
  /** Set when an opponent_player is batting. */
  opponentBatterId?: string;
  /** Set when an opponent_player is pitching. */
  opponentPitcherId?: string;
  outcome: DroppedThirdStrikeOutcome;
  /** Defensive play sequence when batter is thrown out, e.g. [2, 3] for C-to-1B. */
  fieldingSequence?: number[];
  /** Position number of fielder who committed the error (1-9), when outcome is 'reached_on_error'. */
  errorBy?: number;
  /** True when the drop was a wild pitch (vs passed ball). */
  isWildPitch?: boolean;
}

export interface EventVoidedPayload {
  voidedEventId: string;
  voidedSequenceNumber: number;
  /** The original lineup attempt was rejected before it reached the server. */
  cancelledBeforeSync?: boolean;
}

export type GameEventPayload =
  | PitchThrownPayload
  | HitPayload
  | OutPayload
  | SacrificePayload
  | SubstitutionPayload
  | PitchingChangePayload
  | BatterSkippedPayload
  | AutomaticOutPayload
  | ScorePayload
  | BaserunnerMovePayload
  | PickoffPayload
  | RundownPayload
  | DroppedThirdStrikePayload
  | EventVoidedPayload
  | Record<string, unknown>;

export interface GameEvent {
  id: string;
  gameId: string;
  sequenceNumber: number;
  eventType: EventType;
  inning: number;
  isTopOfInning: boolean;
  payload: GameEventPayload;
  occurredAt: string;
  createdBy: string;
  deviceId: string;
  syncedAt?: string;
}
