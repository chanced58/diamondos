import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  Alert,
  TextInput,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  useWindowDimensions,
} from 'react-native';
import { AppModal } from '../../../../../src/navigation/AppModal';
import { useLocalSearchParams, useRouter, Stack, type ErrorBoundaryProps } from 'expo-router';
import { ErrorFallback } from '../../../../../src/features/errors/ErrorFallback';
import { addBatterCandidates } from '../../../../../src/features/scoring/add-batter-candidates';
import { useGameIdentity } from '../../../../../src/features/scoring/use-game-identity';
import { useGameState } from '../../../../../src/features/scoring/use-game-state';
import { useRecordEvent } from '../../../../../src/features/scoring/use-record-event';
import { usePlayFeed } from '../../../../../src/features/scoring/use-play-feed';
import { PlayFeedSheet } from '../../../../../src/features/scoring/PlayFeed';
import { voidEvent as voidEventCascade } from '../../../../../src/features/scoring/void-event';
import { fetchGameEventsForGame } from '../../../../../src/features/scoring/fetch-game-events';
import { hasStartedSinceLastReset } from '../../../../../src/features/scoring/since-last-reset';
import { ScoreBoard } from '../../../../../src/features/scoring/ScoreBoard';
import { CountDisplay } from '../../../../../src/features/scoring/CountDisplay';
import { BaserunnerDisplay } from '../../../../../src/features/scoring/BaserunnerDisplay';
import { PitchInput, trajectoryForOutType } from '../../../../../src/features/scoring/PitchInput';
import { GuestPlayerModal } from '../../../../../src/features/scoring/GuestPlayerModal';
import { useDefensiveLineup } from '../../../../../src/features/scoring/use-defensive-lineup';
import { makeInPlayPitchWrapper, wrapInPlayHandlers } from '../../../../../src/features/scoring/in-play-pitch';
import { createBattedBallSlot } from '../../../../../src/features/scoring/batted-ball-fields';
import { LoadingSpinner } from '@baseball/ui';
import { Q } from '@nozbe/watermelondb';
import { EventType, PitchOutcome, HitType, AdvanceReason, type PitchType, getMaxBattingOrder, getLineupSlotCap, isMidGameExtensionAllowed, isDroppedThirdStrikeAllowed, evaluateGameEnd, shouldEndHalfForRunCap, ghostRunnerBaseForHalf, battingOrderHistory, deriveActiveBattingOrder, deriveDueBatter, isBetweenPlateAppearances, validateLineupContraction, defaultLeagueScoringSettings, attributePlayersForHalf, OUTS_PER_INNING, getPitchComplianceStatus, FIELDING_POSITION_NUMBERS, formatFieldingSequence, sacrificeEligibility, multipleOutEligibility, doublePlayRunnerFields, evaluateHitRunnerOutcomes, evaluatePlayRunnerOutcomes } from '@baseball/shared';
import type { PitchThrownPayload, HitPayload, HitTrajectory, OutPayload, DroppedThirdStrikePayload, DroppedThirdStrikeOutcome, BaserunnerMovePayload, PickoffPayload, ScorePayload, EventVoidedPayload, SubstitutionPayload, PitchingChangePayload, BattingSlot, HalfAttribution, DueBatterResolution } from '@baseball/shared';
import { Feature, SubstitutionType, isCoachRole, isValidTimeZone, utcToZonedDateTime } from '@baseball/shared';
import { useRole } from '../../../../../src/providers/RoleProvider';
import { useLeagueContext } from '../../../../../src/lib/league-settings';
import { useGameScoringSettings } from '../../../../../src/lib/game-scoring-settings';
import { initialBattingOrderSlots, lineupExtensionError, getLineupExtensionHistory, lastBattingTurn, resolveBattingTurn, validateBatterSkip } from '@baseball/shared';
import { database } from '../../../../../src/db';
import { ThemeScope } from '../../../../../src/theme/ThemeScope';
import type { GameEvent as WdbGameEvent } from '../../../../../src/db/models/GameEvent';
import type { Player } from '../../../../../src/db/models/Player';
import type { BattedOutType, DoublePlayPick, RosterPlayer, RunnerOutcome } from '../../../../../src/features/scoring/PitchInput';
import { sacrificeOutcomeOrder } from '../../../../../src/features/scoring/linked-outcome-order';
import { useSyncContext } from '../../../../../src/providers/SyncProvider';
import { isFinalizeConfigured, getFinalizeFailureCount } from '../../../../../src/sync/sync-engine';
import { describeFinalizeStatus } from '../../../../../src/sync/finalize-status';
import { describeClockHold } from '../../../../../src/sync/clock-hold';
import { HeldPlaysNotice } from '../../../../../src/features/scoring/HeldPlaysNotice';
import { describeImportHold } from '../../../../../src/sync/import-hold';
import { addLineupRow, createLocalGuest, prepareLineupRow } from '../../../../../src/features/lineup/local-guest';
import { withLineupChangeLock } from '../../../../../src/features/lineup/lineup-change-lock';
import { useGameLineups } from '../../../../../src/features/lineup/use-game-lineups';
import { currentOpponentPitcherId } from '../../../../../src/features/scoring/opponent-pitcher';
import {
  describeAddPitcherError,
  isOpponentPitcherChoiceComplete,
  resolveOpponentStartingPitcher,
  type OpponentPitcherChoice,
} from '../../../../../src/features/scoring/opponent-starting-pitcher';
import { addOpponentStartingPitcher } from '../../../../../src/features/opponents/opponent-lineup-api';
import { addPlayerSheetCopy, theirPitcherStripLabel } from '../../../../../src/features/scoring/scorer-copy';
import { PhoneBookPane } from '../../../../../src/features/scoring/PhoneBookPane';
import { PitchCountStrip } from '../../../../../src/features/scoring/PitchCountStrip';
import { useOpponentLineup, type OpponentBatter } from '../../../../../src/features/lineup/use-opponent-lineup';
import {
  addNewOpponentBatter,
  addNewOpponentPitcher,
  addOpponentBatterFromRoster,
  opponentDisplayName,
  rosterNotYetBatting,
} from '../../../../../src/features/lineup/opponent-lineup';
import {
  buildGameStartPayload,
  planLineupReplacement,
  isSavedLineupUnchanged,
  savedLineupForStart,
  toggleBattingOrderSlot,
  type ExistingLineupRow,
  type PlanTracking,
} from '../../../../../src/features/lineup/lineup-wizard';
import type { GameLineup } from '../../../../../src/db/models/GameLineup';

/**
 * How an action surface (the pad, the lineup gate, the 3-outs and who's-up
 * prompts) fills its pane: from its content size, not `flex: 1`. `flex: 1` is
 * a basis of 0, so it gave the phone's pane no height to keep and the pad's
 * rows were squeezed on top of each other.
 */
const ACTION_SURFACE_FILL = { flexGrow: 1, flexShrink: 1, flexBasis: 'auto' } as const;

export function ErrorBoundary(props: ErrorBoundaryProps) {
  const { gameId } = useLocalSearchParams<{ gameId: string }>();
  return <ErrorFallback {...props} variant="scorer" gameId={gameId} />;
}

/**
 * Live game scoring screen — the core feature of the mobile app.
 * Works completely offline. All events written to WatermelonDB first,
 * then synced to Supabase in the background.
 *
 * Scorekeeping content always renders Light. The native header (set by
 * `Stack.Screen` below) follows the app theme, so this scope leaves the
 * status bar to the root scope.
 */
export default function ScoringScreen() {
  return (
    <ThemeScope theme="light" statusBar={false}>
      <ScoringScreenContent />
    </ThemeScope>
  );
}

function ScoringScreenContent() {
  const { gameId } = useLocalSearchParams<{ gameId: string }>();

  const router = useRouter();

  // Team identity (roster, league settings), home/away, and the display
  // names all come from the synced games mirror, not route params — a deep
  // link or push notification only ever supplies `gameId`. See
  // use-game-identity.ts for the resolution rules and why they're pulled out
  // of this file.
  const { game, teamId, isHome, teamName, opponentName, homeLabel, awayLabel } =
    useGameIdentity(gameId);

  // Tablet-width layouts put game state and the input surface side by side
  // instead of stacking them, so a scorer on a dugout iPad can see the count,
  // baserunners and due batter while recording the play. Keyed off width
  // rather than device type so it also follows rotation and split view.
  const { width: windowWidth } = useWindowDimensions();
  const isWide = windowWidth >= 768;

  const { gameState, lineScore, events, rawEvents, loading } = useGameState(gameId, teamId);
  const { recordEvent } = useRecordEvent(gameId);
  const { isSyncing, lastSyncError, isOffline, pendingEventsCount, tournamentRejections = [], tournamentRejectionsLoaded, clockHeldEvents = [], importHeldGames = [], triggerSync } = useSyncContext();
  const rejectedChange = tournamentRejections.find((rejection) => rejection.gameId === gameId);
  const clockHold = describeClockHold(clockHeldEvents.filter((held) => held.gameId === gameId).length);
  const importHold = describeImportHold(
    importHeldGames.filter((held) => held.gameId === gameId).reduce((sum, held) => sum + held.eventCount, 0),
  );
  // Recomputed on every render, which — via `isSyncing` above, which flips
  // true→false on every ~30s sync cycle — includes right after each cycle
  // that may have changed the finalize failure count read below. Cheap pure
  // function calls; no memoization needed.
  const finalizeStatus = describeFinalizeStatus({
    configured: isFinalizeConfigured(),
    consecutiveFailures: gameId ? getFinalizeFailureCount(gameId) : 0,
  });
  const { settings: teamLeagueSettings, leagueId, pitchRule } = useLeagueContext(teamId);
  // The scoring toggles the game's team's plan allows at game start (features
  // from /me, cached on device). GAME_START records them for good, so when the
  // plan is unknown (no /me reached yet, tier null) nothing is limited: a
  // paying team offline on a fresh device must not lose a game's tracking.
  const { memberships } = useRole();
  const gameTeamMembership = memberships.find((m) => m.teamId === teamId);
  const planKnown = gameTeamMembership?.tier != null;
  const gameTeamFeatures = gameTeamMembership?.features ?? [];
  const planTracking: PlanTracking = {
    pitchTypeLocation: !planKnown || gameTeamFeatures.includes(Feature.PITCH_TYPE_LOCATION),
    sprayCharts: !planKnown || gameTeamFeatures.includes(Feature.SPRAY_CHARTS),
  };
  const gameScoringSettings = useGameScoringSettings(gameId);
  const leagueSettings = gameScoringSettings.isTournament
    ? (gameScoringSettings.settings ?? defaultLeagueScoringSettings())
    : teamLeagueSettings;
  const maxBatters = getMaxBattingOrder(leagueSettings);
  const midGameExtensionAllowed = isMidGameExtensionAllowed(leagueSettings);

  // League-rule advisories — mercy / run cap / regulation complete. These
  // surface banners; the coach still confirms via the existing End Game /
  // Inning Change controls.
  const gameEndDecision = gameState && lineScore
    ? evaluateGameEnd(
        leagueSettings,
        lineScore,
        gameState.inning,
        gameState.isTopOfInning,
        gameState.outs,
      )
    : null;
  const runCapReached = gameState && lineScore
    ? shouldEndHalfForRunCap(
        leagueSettings,
        lineScore,
        gameState.inning,
        gameState.isTopOfInning,
      )
    : false;
  const ghostRunnerBase = gameState
    ? ghostRunnerBaseForHalf(
        leagueSettings,
        gameState.inning,
        gameState.outs,
        gameState.runnersOnBase,
      )
    : null;
  // Sac fly / sac bunt eligibility per OBR 9.08 — gates the in-play sheet's
  // buttons. Computed without a trajectory (not yet known pre-outcome); the
  // post-out prompt in PitchInput re-derives this with a trajectory via
  // sacEligibilityForTrajectory below.
  const sacEligibility = gameState
    ? sacrificeEligibility({ outs: gameState.outs, runnersOnBase: gameState.runnersOnBase })
    : { sacFly: false, sacBunt: false };

  // Double / triple play offers. Same seam as the sacrifice gates: the batter
  // supplies one out, so every further out needs a runner already on base,
  // and the half ends the moment the third out lands.
  const multipleOut = gameState
    ? multipleOutEligibility({ outs: gameState.outs, runnersOnBase: gameState.runnersOnBase })
    : { doublePlay: false, triplePlay: false };

  // Roster for substitution + pitching-change pickers.
  const [roster, setRoster] = useState<RosterPlayer[]>([]);
  useEffect(() => {
    if (!teamId) return;
    let cancelled = false;
    (async () => {
      const players = await database
        .get<Player>('players')
        .query(Q.where('team_id', teamId), Q.where('is_active', true), Q.sortBy('last_name', Q.asc))
        .fetch();
      if (cancelled) return;
      setRoster(
        players.map((p) => ({
          id: p.remoteId,
          name: p.fullName,
          jerseyNumber: p.jerseyNumber,
          firstName: p.firstName,
          lastName: p.lastName,
          primaryPosition: p.primaryPosition ?? null,
        })),
      );
    })();
    return () => { cancelled = true; };
  }, [teamId]);

  // currentPitcherId is derived from GAME_START / PITCHING_CHANGE /
  // PITCH_THROWN events. When unset, emitted events carry undefined for
  // those fields (the payload types are optional) and stats modules skip
  // the event rather than attribute to a fake player. Scorer establishes
  // the starting values via the "Set Lineup" modal below.
  const currentPitcherId = gameState?.currentPitcherId ?? undefined;
  const defensiveLineup = useDefensiveLineup(gameId, roster);
  const [showLineupModal, setShowLineupModal] = useState(false);
  // Opened from "Start game" with a saved lineup: the wizard opens on its
  // tracking step, the pitcher and order already filled in (Back edits them).
  const [lineupModalFromSaved, setLineupModalFromSaved] = useState(false);
  const openLineupModal = (fromSaved: boolean) => {
    setLineupModalFromSaved(fromSaved);
    setShowLineupModal(true);
  };
  const lineupChangeLockRef = useRef(false);

  // The current batting order, observed reactively from the local WatermelonDB
  // game_lineups mirror (synced both ways with Supabase). Drives the due-batter
  // rotation, and the Add Batter flow uses it to know (a) which players are
  // already in the order and (b) the current max batting_order so the new
  // batter lands at end+1.
  const { rows: observedLineupRows, loaded: lineupLoaded } = useGameLineups(gameId);
  const lineupRows = useMemo(
    () =>
      observedLineupRows.map((row) => ({
        player_id: row.playerRemoteId,
        batting_order: row.battingOrder ?? null,
      })),
    [observedLineupRows],
  );

  // Same roster-size bound the dedicated Lineup screen applies
  // (lineup.tsx:138) — `maxBatters` alone is the league's raw cap and is
  // reused elsewhere (guest slots, the Add Batter flow) where that's
  // correct; the wizard's own selection cap should match the other lineup
  // editor's instead of drifting from it.
  const wizardMaxBatters = getLineupSlotCap(roster.length, maxBatters);

  // Prefill for the pre-game LineupSetupModal: the saved order, slot 1 first
  // (pre-game there are no SUBSTITUTION events to fold in, so this reads the
  // raw rows rather than replaying lineup events through activeTeamOrder.
  const initialBattingOrder = useMemo(
    () =>
      observedLineupRows
        .filter((row) => !row.isGuest && row.battingOrder != null)
        .sort((a, b) => (a.battingOrder ?? 0) - (b.battingOrder ?? 0))
        .map((row) => row.playerRemoteId),
    [observedLineupRows],
  );
  const initialPitcherId =
    observedLineupRows.find((row) => row.startingPosition === 'pitcher')?.playerRemoteId ?? null;
  // A complete saved lineup (set on the Lineup screen or the web) the game
  // can start from without picking everyone again.
  const savedLineup = useMemo(
    () => savedLineupForStart({
      rows: observedLineupRows.map((row) => ({
        playerRemoteId: row.playerRemoteId,
        battingOrder: row.battingOrder ?? null,
        startingPosition: row.startingPosition ?? null,
        isGuest: row.isGuest,
      })),
      rosterIds: roster.map((player) => player.id),
    }),
    [observedLineupRows, roster],
  );

  // ─── Due batter ──────────────────────────────────────────────────────────
  // Our batting order with in-game SUBSTITUTION events (pinch hitters,
  // lineup extensions) folded in. The due batter is the slot after whoever
  // completed our last PA, so a batter added or removed mid-game doesn't
  // shift the rotation — the same derivation the web ScoringBoard uses.
  const baseBattingSlots = useMemo<BattingSlot[]>(
    () =>
      initialBattingOrderSlots(observedLineupRows
        .filter((row) => row.battingOrder != null)
        .map((row) => ({ playerId: row.playerRemoteId, battingOrder: row.battingOrder! })), rawEvents),
    [observedLineupRows, rawEvents],
  );
  const activeTeamOrder = useMemo(
    () => deriveActiveBattingOrder(baseBattingSlots, events, { batsOnTop: !isHome }),
    [baseBattingSlots, events, isHome],
  );
  const battingSlots = useMemo<BattingSlot[]>(
    () => activeTeamOrder.slots.map(({ playerId, battingOrder }) => ({ playerId, battingOrder })),
    [activeTeamOrder],
  );
  const ourBattingOrderHistory = useMemo(
    () => battingOrderHistory(baseBattingSlots, events),
    [baseBattingSlots, events],
  );
  const ourTeamPAs = gameState
    ? (isHome ? gameState.completedBottomHalfPAs : gameState.completedTopHalfPAs)
    : 0;
  const ourLastBatterId = gameState
    ? (isHome ? gameState.lastCompletedBottomHalfBatterId : gameState.lastCompletedTopHalfBatterId)
    : null;
  // 'ask' when no one is entered yet, or a partial order's last batter has
  // just batted — the scorer says who is up rather than the app guessing.
  // A skip or an empty spot is a turn in the order too: rotate from a
  // skipped batter's slot, and past an empty spot, not from whoever last
  // batted.
  const ourLastTurn = useMemo(
    () => lastBattingTurn(events, { batsOnTop: !isHome }),
    [events, isHome],
  );
  const ourResolution = resolveBattingTurn({
    order: activeTeamOrder,
    completedTeamPAs: ourTeamPAs,
    lastBatterOrder: ourLastBatterId ? ourBattingOrderHistory.get(ourLastBatterId) : null,
    lastTurn: ourLastTurn,
  });
  const dueBatter = ourResolution.kind === 'due' ? ourResolution : null;
  const betweenPlateAppearances = isBetweenPlateAppearances(events);
  const lineupExtensionHistory = getLineupExtensionHistory(
    observedLineupRows.filter((row) => row.battingOrder != null).map((row) => ({ playerId: row.playerRemoteId, battingOrder: row.battingOrder! })),
    rawEvents,
  );
  const maxRecordedOrder = lineupExtensionHistory.maxRecordedPosition;
  const canExtendLineup =
    lineupLoaded &&
    midGameExtensionAllowed &&
    betweenPlateAppearances &&
    activeTeamOrder.slots.length < maxBatters &&
    maxRecordedOrder < 30;
  const tournamentLineupMissing =
    gameScoringSettings.isTournament === true &&
    (!lineupLoaded || (isOffline && observedLineupRows.length === 0));
  const scoringRulesBlocked =
    gameScoringSettings.status !== 'ready' || (gameScoringSettings.isTournament === true && !tournamentRejectionsLoaded) || tournamentLineupMissing || !!rejectedChange;

  // Per-PA manual override — the scorer can point the rotation at a
  // different batter (lineup drifted, skipped batter). Cleared when the PA
  // completes; a mid-PA inning change (3rd out on the bases) keeps both the
  // PA count and the override, matching the batter carrying over.
  const [batterOverrideId, setBatterOverrideId] = useState<string | null>(null);
  useEffect(() => {
    setBatterOverrideId(null);
  }, [ourTeamPAs, ourLastTurn?.sequenceNumber]);
  // A batter dropped from the order can't stay the one at the plate.
  useEffect(() => {
    if (batterOverrideId && !battingSlots.some((slot) => slot.playerId === batterOverrideId)) {
      setBatterOverrideId(null);
    }
  }, [batterOverrideId, battingSlots]);

  const weBat = gameState ? (isHome ? !gameState.isTopOfInning : gameState.isTopOfInning) : false;

  // ─── The opposing side ───────────────────────────────────────────────────
  // Their roster and batting order, mirrored locally so a scorer keeping the
  // other team's book keeps working with no signal. Without this every
  // opponent plate appearance is anonymous: nothing to attribute a hit to,
  // and nothing to show the coach about who is coming up.
  const { roster: opponentRoster, slots: opponentSlots, loaded: opponentLineupLoaded } = useOpponentLineup(
    gameId,
    game?.opponentTeamId,
    game?.leagueGameId,
  );
  // The Start Game wizard's "Their starting pitcher" step: who they may pick,
  // and the pitcher their saved lineup already names (preselected).
  const startWizardOpponentRoster = useMemo(
    () => opponentRoster.map((player) => ({ id: player.remoteId, name: opponentDisplayName(player) })),
    [opponentRoster],
  );
  const initialOpponentPitcherId = useMemo(() => {
    const fromLineup = currentOpponentPitcherId(
      opponentSlots.map((slot) => ({ opponentPlayerRemoteId: slot.playerId, startingPosition: slot.startingPosition ?? null })),
      [],
      isHome,
    );
    return fromLineup && startWizardOpponentRoster.some((player) => player.id === fromLineup) ? fromLineup : null;
  }, [opponentSlots, isHome, startWizardOpponentRoster]);
  // Their completed PAs are the other half's — the mirror of ourTeamPAs.
  const opponentPAs = gameState
    ? (isHome ? gameState.completedTopHalfPAs : gameState.completedBottomHalfPAs)
    : 0;
  const activeOpponentOrder = useMemo(
    () => deriveActiveBattingOrder(opponentSlots, rawEvents, { batsOnTop: isHome, forOpponent: true }),
    [opponentSlots, rawEvents, isHome],
  );
  const opponentBattingSlots = activeOpponentOrder.slots;
  const opponentBattingOrderHistory = useMemo(
    () => battingOrderHistory(opponentBattingSlots, events, { forOpponent: true }),
    [opponentBattingSlots, events],
  );
  const opponentLastBatterId = gameState
    ? (isHome ? gameState.lastCompletedTopHalfBatterId : gameState.lastCompletedBottomHalfBatterId)
    : null;
  const opponentLastTurn = useMemo(
    () => lastBattingTurn(events, { batsOnTop: isHome }),
    [events, isHome],
  );
  const opponentResolution: DueBatterResolution = gameScoringSettings.isTournament && activeOpponentOrder.dueVacancyIndex !== null
    ? { kind: 'vacancy', index: activeOpponentOrder.dueVacancyIndex }
    : gameScoringSettings.isTournament && activeOpponentOrder.nextBatterId
    ? { kind: 'due' as const, playerId: activeOpponentOrder.nextBatterId,
        battingOrder: activeOpponentOrder.nextBattingOrderPosition!, index: opponentBattingSlots.findIndex((slot) => slot.playerId === activeOpponentOrder.nextBatterId) }
    : resolveBattingTurn({
      order: activeOpponentOrder,
      completedTeamPAs: opponentPAs,
      lastBatterOrder: opponentLastBatterId ? opponentBattingOrderHistory.get(opponentLastBatterId) : null,
      lastTurn: opponentLastTurn,
    });
  const opponentDueBatter = opponentResolution.kind === 'due' ? opponentResolution : null;
  const [opponentBatterOverrideId, setOpponentBatterOverrideId] = useState<string | null>(null);
  useEffect(() => {
    setOpponentBatterOverrideId(null);
  }, [opponentPAs, opponentLastTurn?.sequenceNumber]);
  useEffect(() => {
    if (opponentBatterOverrideId && !opponentBattingSlots.some((slot) => slot.playerId === opponentBatterOverrideId)) {
      setOpponentBatterOverrideId(null);
    }
  }, [opponentBatterOverrideId, opponentBattingSlots]);
  // Opponent batters can only be named when the game has an opponent team on
  // file; without one their half stays anonymous (engine state), as before.
  const canNameOpponentBatters = !!game?.opponentTeamId;
  const opponentNeedsBatter =
    canNameOpponentBatters &&
    opponentLineupLoaded &&
    !opponentBatterOverrideId &&
    opponentResolution.kind === 'ask';
  const opponentBatterId =
    opponentBatterOverrideId ??
    opponentDueBatter?.playerId ??
    (canNameOpponentBatters ? null : gameState?.currentBatterId ?? null);
  const opponentNameById = useMemo(
    () => new Map([...opponentRoster.map((player) => [player.remoteId, opponentDisplayName(player)] as const), ...opponentSlots.map((s) => [s.playerId, s.name] as const)]),
    [opponentSlots, opponentRoster],
  );
  // "On their roster" offers only players not yet in the order (a lineup row,
  // or a slot the active order gained through a substitution or extension).
  const opponentRosterNotBatting = useMemo(
    () => rosterNotYetBatting(
      opponentRoster,
      [...opponentSlots, ...opponentBattingSlots].map((slot) => slot.playerId),
    ),
    [opponentRoster, opponentSlots, opponentBattingSlots],
  );
  const [showOpponentBatterPicker, setShowOpponentBatterPicker] = useState(false);
  const [showAddOpponentBatter, setShowAddOpponentBatter] = useState(false);
  const [showAddOurBatter, setShowAddOurBatter] = useState(false);
  const [showChangeOpponentPitcher, setShowChangeOpponentPitcher] = useState(false);
  const [contractionSide, setContractionSide] = useState<'us' | 'opponent'>('us');
  const [showRemoveBatter, setShowRemoveBatter] = useState(false);
  const [removingBatter, setRemovingBatter] = useState(false);
  const contractionOrder = contractionSide === 'us' ? activeTeamOrder : activeOpponentOrder;
  const [caughtStealingFor, setCaughtStealingFor] =
    useState<{ base: 1 | 2 | 3; runnerId: string; name: string } | null>(null);

  /**
   * Add someone to the opposing order mid-game, either from their known
   * roster or as a brand-new name. Both write locally first; the sync engine
   * pushes the player before the lineup row so the FK holds.
   */
  async function handleAddOpponentBatter(input:
    | { kind: 'roster'; opponentPlayerId: string }
    | { kind: 'new'; firstName: string; lastName: string; jerseyNumber: string }
  ): Promise<string | null> {
    if (!gameState) return 'The game is still loading.';
    const currentGameState = gameState;
    if (lineupChangeLockRef.current) return 'A lineup change is already being saved.';
    let extension: { battingOrder: number; record: (playerId: string, position: number) => Promise<void> } | undefined;
    if (gameScoringSettings.isTournament && gameStarted) {
      if (!midGameExtensionAllowed) return 'The tournament rules do not allow lineup extension.';
      if (!betweenPlateAppearances) return 'Finish the current plate appearance before changing the lineup.';
      const opponentHistory = getLineupExtensionHistory(opponentSlots, rawEvents, { forOpponent: true });
      const maxPosition = opponentHistory.maxRecordedPosition;
      const reason = lineupExtensionError({ activeCount: activeOpponentOrder.slots.length, maxBatters, maxRecordedPosition: maxPosition });
      if (reason) return reason;
      if (input.kind === 'roster' && opponentHistory.playerIds.has(input.opponentPlayerId)) return 'That player already has a batting slot.';
      extension = { battingOrder: maxPosition + 1, record: (playerId, position) =>
        recordEvent(EventType.SUBSTITUTION, currentGameState.inning, currentGameState.isTopOfInning, {
          substitutionType: SubstitutionType.LINEUP_EXTENSION, inPlayerId: playerId,
          battingOrderPosition: position, isOpponentSubstitution: true,
        }).then(() => undefined) };
    }
    lineupChangeLockRef.current = true;
    try {
    const result =
      input.kind === 'roster'
        ? await addOpponentBatterFromRoster({
            gameRemoteId: gameId,
            opponentPlayerRemoteId: input.opponentPlayerId,
            maxBatters,
            extension,
          })
        : game?.opponentTeamId
          ? await addNewOpponentBatter({
              gameRemoteId: gameId,
              opponentTeamId: game.opponentTeamId,
              firstName: input.firstName,
              lastName: input.lastName,
              jerseyNumber: input.jerseyNumber,
              maxBatters,
              // On a league game everyone added to their side is an unknown
              // player of this game, matched to their roster afterwards.
              placeholderGameId: game.leagueGameId,
              extension,
            })
          : ({ ok: false, message: 'This game has no opponent team on file.' } as const);

    if (!result.ok) return result.message;
    setShowAddOpponentBatter(false);
    // Sync opportunistically — a failure here is invisible and harmless, the
    // rows are already durable locally and the next cycle will carry them.
    triggerSync().catch(() => {});
    return null;
    } finally {
      lineupChangeLockRef.current = false;
    }
  }

  /**
   * Add someone to OUR order mid-game: a rostered player who wasn't in the
   * pre-game lineup, or a late arrival who isn't on the roster at all.
   *
   * The second path creates a guest-only identity, the same shape the guest
   * picker produces. It is offered whatever the league's guests.allowed
   * setting says: that flag governs whether outside players may appear in a
   * league's games, and a coach standing at a field with a player in front of
   * them needs to record what actually happened either way. countTowardStats
   * still follows the league default, so the rule keeps its effect on the
   * numbers.
   */
  async function handleAddOurBatter(input:
    | { kind: 'roster'; opponentPlayerId: string }
    | { kind: 'new'; firstName: string; lastName: string; jerseyNumber: string }
  ): Promise<string | null> {
    if (input.kind === 'roster') {
      const message = await handleAddBatter(input.opponentPlayerId);
      if (message) return message;
      setShowAddOurBatter(false);
      return null;
    }

    const jersey = input.jerseyNumber.trim();
    if (gameScoringSettings.isTournament) return 'Add this player to the tournament team roster before placing them in the lineup.';
    const result = await createLocalGuest({
      gameRemoteId: gameId,
      leagueId: leagueId ?? null,
      firstName: input.firstName.trim(),
      lastName: input.lastName.trim(),
      jerseyNumber: jersey ? Number(jersey) : null,
      countTowardStats: leagueSettings.guests.countTowardStatsDefault,
      maxBatters,
    });
    if (!result.ok) return result.message;
    setShowAddOurBatter(false);
    triggerSync().catch(() => {});
    return null;
  }

  // Who follows the batter at the plate, in whichever order is batting —
  // one PA past the current hitter, and past a manual override too, so
  // pointing the rotation at someone else moves on-deck with it.
  //
  // Falls back to our own due batter when the opponent is up and we have no
  // order for them: nobody is at our plate then, so the due batter already IS
  // who leads off our next turn and the slot after them would skip a hitter.
  const nextBatter = useMemo(() => {
    const slots = weBat
      ? battingSlots
      : opponentBattingSlots;
    const overrideId = weBat ? batterOverrideId : opponentBatterOverrideId;
    const current = weBat ? dueBatter : opponentDueBatter;

    if (slots.length === 0) return weBat ? null : dueBatter;

    const overrideIndex = overrideId
      ? [...slots]
          .sort((a, b) => a.battingOrder - b.battingOrder)
          .findIndex((slot) => slot.playerId === overrideId)
      : -1;
    const currentIndex = overrideIndex >= 0 ? overrideIndex : current?.index ?? -1;
    if (currentIndex < 0) return null;
    // After the last batter an empty spot (a dropped batter's) is next.
    const vacancies = weBat ? activeTeamOrder.vacancyCount : activeOpponentOrder.vacancyCount;
    if (currentIndex + 1 >= slots.length && vacancies > 0) return null;
    return deriveDueBatter(slots, currentIndex + 1);
  }, [
    weBat, battingSlots, opponentBattingSlots, batterOverrideId,
    opponentBatterOverrideId, dueBatter, opponentDueBatter,
    activeTeamOrder.vacancyCount, activeOpponentOrder.vacancyCount,
  ]);
  /**
   * Name for a next-up slot. The id came from whichever order is batting, so
   * try the opponent's names first and fall back to ours — the two id spaces
   * are disjoint (players vs opponent_players), so a hit is unambiguous.
   */
  const nextBatterName = (playerId: string) =>
    opponentNameById.get(playerId) ?? batterName(playerId);
  // Effective batter for our offensive half: manual override → lineup-derived
  // due batter. Engine state is only a stand-in while the lineup is still
  // loading; once it has, an unknown batter is asked for ("Who's up?"), never
  // guessed — the engine's current batter is just whoever batted last.
  const ourBatterId =
    batterOverrideId ?? dueBatter?.playerId ?? (lineupLoaded ? null : gameState?.currentBatterId ?? null);
  const ourNeedsBatter = lineupLoaded && !batterOverrideId && ourResolution.kind === 'ask';
  /** Whoever is actually at the plate right now, either side. */
  const currentPlateBatterId = weBat ? ourBatterId : opponentBatterId;
  const battingOrderTitle = weBat
    ? `${teamName} batting order`
    : `${opponentName} batting order`;
  const onDeckBatterId =
    nextBatter && nextBatter.playerId !== currentPlateBatterId
      ? nextBatter.playerId
      : null;


  // Our current pitcher, derived from the event stream so it persists across
  // innings — gameState.currentPitcherId is reset to null by INNING_CHANGE, so
  // relying on it would drop pitcher attribution (and pitch counts) from the
  // second defensive inning on. GAME_START seeds our starter; our own
  // PITCHING_CHANGE events update it.
  const ourPitcherId = useMemo(() => {
    let pid: string | null = null;
    for (const ev of events) {
      if (ev.eventType === EventType.GAME_START) {
        const p = ev.payload as { homeLineupPitcherId?: string; awayLineupPitcherId?: string };
        pid = (isHome ? p.homeLineupPitcherId : p.awayLineupPitcherId) ?? pid;
      } else if (ev.eventType === EventType.PITCHING_CHANGE) {
        const p = ev.payload as { newPitcherId?: string; isOpponentChange?: boolean };
        if (!p.isOpponentChange && p.newPitcherId) pid = p.newPitcherId;
      }
    }
    return pid;
  }, [events, isHome]);

  // Their pitcher: their lineup's P, then their own pitching changes. Kept
  // apart from gameState.currentPitcherId, which INNING_CHANGE resets and
  // which mobile never sets for the opponent. Null leaves events unattributed.
  const opponentPitcherId = useMemo(
    () => currentOpponentPitcherId(
      opponentSlots.map((slot) => ({
        opponentPlayerRemoteId: slot.playerId,
        startingPosition: slot.startingPosition ?? null,
      })),
      events,
      isHome,
    ),
    [opponentSlots, events, isHome],
  );

  // Every platform player id we can safely attribute events to: our roster
  // plus everyone in the lineup (guests included). Ids outside this set are
  // opponent players (or stale leaks) and must go in opponent* fields.
  const ourPlayerIds = useMemo(() => {
    const ids = new Set<string>();
    for (const p of roster) ids.add(p.id);
    for (const row of observedLineupRows) ids.add(row.playerRemoteId);
    return ids;
  }, [roster, observedLineupRows]);

  // Half-aware batter/pitcher payload attribution. Replaces the old fixed
  // batterId/pitcherId spread, which mis-filed opponent ids under batterId
  // during the opponent's offensive half.
  const halfAttribution: HalfAttribution = gameState
    ? attributePlayersForHalf({
        weAreHome: isHome,
        isTopOfInning: gameState.isTopOfInning,
        ourBatterId,
        ourPitcherId,
        statePitcherId: gameState.currentPitcherId,
        opponentPitcherId,
        // Prefer the batter derived from the opponent's own order over
        // gameState.currentBatterId. The latter is only ever set by a
        // previous PITCH_THROWN, so for an opponent half it is null until
        // someone has already batted anonymously — which is exactly the gap
        // that left their runners without an identity.
        stateBatterId: opponentBatterId ?? gameState.currentBatterId,
        ourPlayerIds,
      })
    : {};
  // Pitcher-only subset for baserunning payloads (pickoffs, runner outs).
  const pitcherAttribution = {
    ...(halfAttribution.pitcherId ? { pitcherId: halfAttribution.pitcherId } : {}),
    ...(halfAttribution.opponentPitcherId
      ? { opponentPitcherId: halfAttribution.opponentPitcherId }
      : {}),
  };

  // Batted-ball fields handed over by PitchInput immediately before an in-play
  // handler runs; each handler takes them into its payload, which empties the
  // slot. Cleared on every non-in-play pitch too, so a location from an
  // abandoned flow can never attach to a later play.
  const battedBallSlot = useRef(createBattedBallSlot()).current;

  // Wraps the in-play terminal handlers (Hit / Out / error / sac / double
  // play / triple play) so each records its implied PITCH_THROWN first —
  // see in-play-pitch.ts. This is the single choke point all eleven of
  // those handlers flow through at the PitchInput prop boundary below.
  const withInPlayPitch = useMemo(
    () =>
      makeInPlayPitchWrapper(recordEvent, () =>
        gameState
          ? { inning: gameState.inning, isTopOfInning: gameState.isTopOfInning, attribution: halfAttribution }
          : null,
      ),
    [recordEvent, gameState, halfAttribution],
  );

  // Built from IN_PLAY_HANDLER_TERMINALS (in-play-pitch.ts) rather than
  // eleven hand-written `withInPlayPitch(EventType.X, handler)` JSX props:
  // wrapInPlayHandlers requires every key that map declares, so dropping a
  // handler here — or the map gaining a key this object doesn't supply —
  // is a `pnpm type-check` failure, not a silent gap in the wired set.
  const wrappedInPlayHandlers = useMemo(
    () =>
      wrapInPlayHandlers(withInPlayPitch, {
        onRecordHit: handleHit,
        onRecordHitWithRunnerOutcomes: handleHitWithRunnerOutcomes,
        onRecordSacrificeWithRunnerOutcomes: handleSacrificeWithRunnerOutcomes,
        onRecordOut: handleOut,
        onRecordError: handleError,
        onRecordSacFly: handleSacrificeFly,
        onRecordSacBunt: handleSacrificeBunt,
        onRecordSacFlyFromOut: handleSacrificeFlyFromOut,
        onRecordSacBuntFromOut: handleSacrificeBuntFromOut,
        onRecordFieldersChoice: handleFieldersChoice,
        onRecordDoublePlay: handleDoublePlay,
        onRecordTriplePlay: handleTriplePlay,
      }),
    [withInPlayPitch],
  );

  // Display names for the "Now batting" strip + batter picker: roster names
  // win; ad-hoc guests fall back to their lineup display name.
  const nameById = useMemo(() => {
    const m = new Map<string, string>();
    for (const row of observedLineupRows) {
      if (row.guestDisplayName) m.set(row.playerRemoteId, row.guestDisplayName);
    }
    for (const p of roster) m.set(p.id, p.name);
    return m;
  }, [roster, observedLineupRows]);
  const [showBatterPicker, setShowBatterPicker] = useState(false);

  // League-pool guests (and any other lineup player outside the roster whose
  // row carries no display name) still have a local players row — resolve
  // their names so the batter strip/picker never shows "Unknown".
  const [extraNames, setExtraNames] = useState<Record<string, string>>({});
  useEffect(() => {
    const missing = battingSlots
      .map((s) => s.playerId)
      .filter((id) => !nameById.has(id));
    if (missing.length === 0) return;
    let cancelled = false;
    (async () => {
      const players = await database
        .get<Player>('players')
        .query(Q.where('remote_id', Q.oneOf(missing)))
        .fetch();
      if (cancelled) return;
      setExtraNames((prev) => ({
        ...prev,
        ...Object.fromEntries(players.map((p) => [p.remoteId, p.fullName])),
      }));
    })();
    return () => { cancelled = true; };
  }, [battingSlots, nameById]);
  const batterName = (id: string) => nameById.get(id) ?? extraNames[id] ?? 'Unknown batter';

  // Both sides' names, flattened to id -> display name for the play feed.
  // nameById wins over extraNames (same precedence as batterName above);
  // opponentTeamId ids are a disjoint id space so ordering between the two
  // teams doesn't matter.
  const playFeedPlayerNames = useMemo<Record<string, string>>(() => {
    const map: Record<string, string> = { ...extraNames };
    for (const [id, name] of nameById) map[id] = name;
    for (const [id, name] of opponentNameById) map[id] = name;
    return map;
  }, [nameById, extraNames, opponentNameById]);
  const playFeedRows = usePlayFeed(rawEvents, playFeedPlayerNames);

  /**
   * The batting team's order, whichever side that is — the card the scorer
   * reads between pitches to see who is up, who follows, and who is due an
   * inning from now. Positions come from the lineup row (a mid-game move is
   * reflected) and fall back to the player's usual spot.
   */
  const battingOrderView = useMemo<BattingOrderRow[]>(() => {
    if (!weBat) {
      return opponentBattingSlots.map((slot) => ({
        playerId: slot.playerId,
        battingOrder: slot.battingOrder,
        name: opponentNameById.get(slot.playerId) ?? 'Opponent batter',
        position: opponentSlots.find((row) => row.playerId === slot.playerId)?.startingPosition ?? null,
      }));
    }
    const positionByPlayer = new Map(
      observedLineupRows.map((row) => [row.playerRemoteId, row.startingPosition ?? null]),
    );
    const rosterById = new Map(roster.map((p) => [p.id, p]));
    return [...battingSlots]
      .sort((a, b) => a.battingOrder - b.battingOrder)
      .map((slot) => {
        const player = rosterById.get(slot.playerId);
        const name = batterName(slot.playerId);
        return {
          playerId: slot.playerId,
          battingOrder: slot.battingOrder,
          name: player?.jerseyNumber != null ? `#${player.jerseyNumber} ${name}` : name,
          position:
            positionByPlayer.get(slot.playerId) ?? player?.primaryPosition ?? null,
        };
      });
  }, [weBat, opponentSlots, opponentBattingSlots, opponentNameById, battingSlots, observedLineupRows, roster, nameById, extraNames]);

  const gameStarted = useMemo(
    () => events.some((e) => e.eventType === EventType.GAME_START),
    [events],
  );

  // The batting side has no one due (order empty, or a partial order's last
  // batter just batted): the pad is replaced by "Who's up?" and the prompt
  // opens on its own, once per plate appearance — never over the "3 outs"
  // screen, where no one is coming up until the half changes.
  // An empty spot left by a dropped batter is up for the batting side (a
  // batter the scorer picks with Change bats instead). Its automatic out is
  // offered in place of the pad.
  const sideResolution = weBat ? ourResolution : opponentResolution;
  const sideDueVacancyIndex =
    gameStarted &&
    !gameState?.isFinal &&
    (gameState?.outs ?? 0) < OUTS_PER_INNING &&
    sideResolution.kind === 'vacancy' &&
    !(weBat ? batterOverrideId : opponentBatterOverrideId)
      ? sideResolution.index
      : null;
  const sideDueVacancySpot = sideDueVacancyIndex === null
    ? null
    : (weBat ? battingSlots : opponentBattingSlots).length + sideDueVacancyIndex + 1;
  // The slot of whoever is at the plate, for Skip.
  const plateBatterSlot = currentPlateBatterId
    ? (weBat ? battingSlots : opponentBattingSlots).find((slot) => slot.playerId === currentPlateBatterId) ?? null
    : null;
  const skipError = validateBatterSkip({
    betweenPlateAppearances,
    outs: gameState?.outs ?? 0,
    hasDueTurn: !!plateBatterSlot && sideDueVacancyIndex === null,
  });

  const sideNeedsBatter =
    gameStarted &&
    !gameState?.isFinal &&
    (gameState?.outs ?? 0) < OUTS_PER_INNING &&
    (weBat ? ourNeedsBatter : opponentNeedsBatter);
  useEffect(() => {
    if (!sideNeedsBatter) return;
    if (weBat) setShowAddOurBatter(true);
    else setShowAddOpponentBatter(true);
  }, [sideNeedsBatter, weBat, ourTeamPAs, opponentPAs]);

  // What this game is tracking, chosen by the scorer at start and carried on
  // the GAME_START payload. Same keys and `!== false` defaulting as the web
  // scorer (see score/page.tsx) so a game started on either client reads the
  // same on the other, and games started before the toggles existed keep the
  // old always-on behavior.
  const scoringConfig = useMemo(() => {
    const startEvent = events.find((e) => e.eventType === EventType.GAME_START);
    const gsp = (startEvent?.payload ?? {}) as Record<string, unknown>;
    return {
      pitchType: gsp.pitchTypeEnabled !== false,
      pitchLocation: gsp.pitchLocationEnabled !== false,
      hitLocation: gsp.hitLocationEnabled !== false,
    };
  }, [events]);

  // ─── Pitch-count compliance ─────────────────────────────────────────────
  // Cumulative game total for the pitcher of record (the old label called
  // this "Pitches (this AB)" but currentPitcherPitchCount was always the
  // game total). Compliance thresholds come from the league's default rule.
  //
  // On defense the pitcher of record is ours (from ourPitcherId, which
  // survives inning changes); on offense it's the opponent's. The compliance
  // chip is shown only for our own pitcher — applying our league's rule to
  // the opponent's pitcher would be meaningless.
  // Rest days count from the game's local calendar day — the UTC day when the
  // zone is unknown, matching the server's gameLocalDate. Noon UTC on that day
  // keeps getEligibleDate's local-zone arithmetic on the same date in every
  // US zone, DST included.
  const gameDateIso = game
    ? `${utcToZonedDateTime(new Date(game.scheduledAt), isValidTimeZone(game.timeZone) ? game.timeZone : 'UTC').date}T12:00:00.000Z`
    : new Date().toISOString();
  // Phones only: the book's "Change their pitcher" row scrolls out of sight
  // under the pad, so while we bat the always-visible pitch strip names their
  // pitcher, counts their pitches and opens their pitching change. Tablets
  // keep the book in view and the strip as it was.
  const stripShowsTheirPitcher = !isWide && weBat && !!game?.opponentTeamId;
  const displayPitcherId = weBat
    ? ((stripShowsTheirPitcher ? opponentPitcherId : null) ?? gameState?.currentPitcherId ?? null)
    : (ourPitcherId ?? gameState?.currentPitcherId ?? null);
  const currentPitchTotal =
    gameState && displayPitcherId
      ? gameState.pitcherPitchCounts[displayPitcherId] ?? 0
      : gameState?.currentPitcherPitchCount ?? 0;
  const pitchStatus =
    pitchRule && displayPitcherId && ourPlayerIds.has(displayPitcherId)
      ? getPitchComplianceStatus(displayPitcherId, currentPitchTotal, pitchRule, gameDateIso)
      : null;
  const currentStrikeTotal =
    gameState && displayPitcherId ? gameState.pitcherStrikeCounts[displayPitcherId] ?? 0 : 0;

  // Game totals for the staff currently on the mound — the current pitcher's
  // own line plus everyone who preceded them for that team. Summed over the
  // side displayPitcherId belongs to, so a relief appearance reads against
  // the team's workload rather than against both teams' pitches combined.
  const staffTotals = useMemo(() => {
    if (!gameState) return { pitches: 0, strikes: 0 };
    const displayPitcherIsOurs = displayPitcherId ? ourPlayerIds.has(displayPitcherId) : !weBat;
    let pitches = 0;
    let strikes = 0;
    for (const [pitcherId, count] of Object.entries(gameState.pitcherPitchCounts)) {
      if (ourPlayerIds.has(pitcherId) !== displayPitcherIsOurs) continue;
      pitches += count;
      strikes += gameState.pitcherStrikeCounts[pitcherId] ?? 0;
    }
    return { pitches, strikes };
  }, [gameState, displayPitcherId, ourPlayerIds, weBat]);

  const theirPitcherInStrip = stripShowsTheirPitcher
    ? theirPitcherStripLabel(opponentPitcherId ? opponentNameById.get(opponentPitcherId) ?? 'Unknown player' : null)
    : null;

  // Per-roster-player pitch totals + compliance level for the pitching-change
  // picker, so the coach sees who is near/over their limit before choosing.
  const pitcherBadges = useMemo(() => {
    if (!gameState) return {};
    const badges: Record<string, { count: number; level: 'ok' | 'warning' | 'danger' | 'over' }> = {};
    for (const p of roster) {
      const count = gameState.pitcherPitchCounts[p.id] ?? 0;
      let level: 'ok' | 'warning' | 'danger' | 'over' = 'ok';
      if (pitchRule) {
        const s = getPitchComplianceStatus(p.id, count, pitchRule, gameDateIso);
        level = s.isOverLimit ? 'over' : s.isAtLimit ? 'danger' : s.isAtWarning ? 'warning' : 'ok';
      }
      badges[p.id] = { count, level };
    }
    return badges;
  }, [gameState, roster, pitchRule, gameDateIso]);

  // Dropped-third-strike modal — opened either by the manual button in
  // PitchInput, or automatically by handlePitch when a 3rd-strike pitch is
  // recorded with D3K eligibility (first base empty or two outs).
  const [showD3KModal, setShowD3KModal] = useState(false);
  // Guest-player modal — open via the small button on the score screen,
  // gated on the league's guests.allowed flag.
  const [showGuestModal, setShowGuestModal] = useState(false);
  const [showPlayFeed, setShowPlayFeed] = useState(false);

  async function handlePitch(
    outcome: PitchOutcome,
    pitchType?: PitchType,
    zoneLocation?: number,
  ) {
    if (!gameState) return;
    battedBallSlot.clear();
    const payload: PitchThrownPayload = {
      ...halfAttribution,
      outcome,
      ...(pitchType ? { pitchType } : {}),
      // 0 is a meaningful value here (outside the zone), so check for
      // undefined rather than truthiness.
      ...(zoneLocation !== undefined ? { zoneLocation } : {}),
    };
    await recordEvent(
      EventType.PITCH_THROWN,
      gameState.inning,
      gameState.isTopOfInning,
      payload,
    );

    // HBP is a two-event pair (mirrors the web ScoringBoard): the pitch
    // records the delivery; the HIT_BY_PITCH event places the batter on
    // first and force-advances runners in deriveGameState + stats.
    if (outcome === PitchOutcome.HIT_BY_PITCH) {
      await recordEvent(EventType.HIT_BY_PITCH, gameState.inning, gameState.isTopOfInning, {
        ...halfAttribution,
      });
      return;
    }

    // Auto-complete walks and strikeouts from pitch progression so the scorer
    // doesn't need to tap a separate button. gameState here is the pre-pitch
    // value; +1 reflects the increment this pitch will produce.
    if (outcome === PitchOutcome.BALL && gameState.balls + 1 >= 4) {
      await handleWalk();
      return;
    }
    const isStrikePitch =
      outcome === PitchOutcome.SWINGING_STRIKE ||
      outcome === PitchOutcome.CALLED_STRIKE ||
      outcome === PitchOutcome.FOUL_TIP;
    if (isStrikePitch && gameState.strikes + 1 >= 3) {
      // Per OBR 5.05(a)(2): D3K only applies when first base is unoccupied
      // or there are two outs. Otherwise the batter is out regardless. Some
      // youth leagues disable the rule entirely (settings.rules.droppedThirdStrike).
      const eligible =
        isDroppedThirdStrikeAllowed(leagueSettings) &&
        (gameState.outs === 2 || !gameState.runnersOnBase.first);
      if (eligible) {
        setShowD3KModal(true);
      } else {
        await handleStrikeout();
      }
    }
  }

  async function handleHit(hitType: HitType, trajectory: HitTrajectory) {
    if (!gameState) return;
    const payload: HitPayload = {
      ...halfAttribution,
      ...battedBallSlot.take(),
      hitType,
      trajectory,
    };
    await recordEvent(EventType.HIT, gameState.inning, gameState.isTopOfInning, payload);
  }

  /**
   * Records the HIT plus any linked BASERUNNER_OUT / BASERUNNER_ADVANCE
   * events (via relatedEventId) so the engine + stats correctly suppress
   * default scoring for held or thrown-out runners and so the play feed
   * shows e.g. "Double (Runner thrown out at 3B)". A thrown-out runner's
   * putout order rides on its BASERUNNER_OUT when the scorer entered one.
   */
  async function handleHitWithRunnerOutcomes(
    hitType: HitType,
    outcomes: RunnerOutcome[],
    trajectory: HitTrajectory,
  ) {
    if (!gameState) return;
    // The prompt refuses to confirm an impossible combination, so this is a
    // second line of defence rather than the gate.
    const evaluation = evaluateHitRunnerOutcomes(
      hitType,
      outcomes.map(({ fromBase, runnerId: _runnerId, ...choice }) => ({ fromBase, choice })),
    );
    if (evaluation.error) {
      console.warn(`handleHitWithRunnerOutcomes: refused game=${gameId}: ${evaluation.error}`);
      return;
    }
    // RBI on a hit is derived from runners the HIT itself scores, and a runner
    // with a linked outcome is deliberately excluded from that — so a runner
    // who scores by advancing beyond the standard base would drive in nothing.
    // Only when that happens is the count made explicit; otherwise rbis stays
    // omitted and derivation (batting-stats, maxpreps-export) is untouched.
    const anyAdvancedHome = outcomes.some((o) => o.kind === 'advanced' && o.toBase === 4);
    const payload: HitPayload = {
      ...halfAttribution,
      ...battedBallSlot.take(),
      hitType,
      trajectory,
      ...(anyAdvancedHome ? { rbis: evaluation.rbis } : {}),
    };
    const hitId = await recordEvent(
      EventType.HIT,
      gameState.inning,
      gameState.isTopOfInning,
      payload,
    );
    await recordLinkedRunnerOutcomes(hitId, outcomes);
  }

  /**
   * Records each runner's linked outcome on a play (hit or sacrifice), with
   * `relatedEventId` → the play: BASERUNNER_OUT (with the putout order when
   * entered) for a thrown-out runner, BASERUNNER_ADVANCE for a hold or an
   * extra base, and a SCORE (0 RBI — the play carries the RBI) for an advance
   * home. The standard outcome ('auto') needs no event.
   */
  async function recordLinkedRunnerOutcomes(playId: string, outcomes: RunnerOutcome[]) {
    if (!gameState) return;
    for (const outcome of outcomes) {
      if (outcome.kind === 'auto') continue;
      if (outcome.kind === 'thrown_out') {
        await recordEvent(EventType.BASERUNNER_OUT, gameState.inning, gameState.isTopOfInning, {
          runnerId: outcome.runnerId,
          fromBase: outcome.fromBase,
          ...pitcherAttribution,
          relatedEventId: playId,
          reason: AdvanceReason.ON_PLAY,
          // The base he was put out at, when the scorer said (a sac bunt).
          ...(outcome.atBase ? { toBase: outcome.atBase } : {}),
          ...(outcome.fieldingSequence?.length ? { fieldingSequence: outcome.fieldingSequence } : {}),
        });
      } else {
        // 'held' stops short of the default advance; 'advanced' goes beyond
        // it. Both are a linked BASERUNNER_ADVANCE to the runner's real base.
        const crossedAfterThirdOut = outcome.kind === 'advanced' && outcome.afterThirdOut === true;
        await recordEvent(EventType.BASERUNNER_ADVANCE, gameState.inning, gameState.isTopOfInning, {
          runnerId: outcome.runnerId,
          fromBase: outcome.fromBase,
          toBase: outcome.toBase,
          reason: AdvanceReason.ON_PLAY,
          relatedEventId: playId,
          ...(crossedAfterThirdOut ? { afterThirdOut: true } : {}),
        });
        // A run that crossed after the third out of a time play counts
        // nowhere: no SCORE (OBR 5.08(a)).
        if (crossedAfterThirdOut) continue;
        // An advance to home clears the base but never credits the run — the
        // SCORE does, same as a stolen base of home. RBI rides on the play
        // itself, so this carries none. Linked to the play so voiding the
        // play also voids the run (void-event.ts).
        if (outcome.kind === 'advanced' && outcome.toBase === 4) {
          const scorePayload: ScorePayload = {
            scoringPlayerId: outcome.runnerId,
            rbis: 0,
            relatedEventId: playId,
          };
          await recordEvent(EventType.SCORE, gameState.inning, gameState.isTopOfInning, scorePayload);
        }
      }
    }
  }

  /**
   * A sac fly or sac bunt with per-runner outcomes (OBR 9.08 checked again
   * here, and on a time play the scorer's answer per run on whether it beat
   * the third out, OBR 5.08(a); the prompt already refuses an invalid set). RBI rides on
   * the sacrifice explicitly when any runner has a linked outcome — derivation
   * from the default would miss a runner who tagged home, or credit one who
   * held — and is left to derivation otherwise; on a time play it counts only
   * the runs that beat the third out. Those are written before the runner
   * outs, and a run that came after it as an advance home with no SCORE
   * (sacrificeOutcomeOrder), so every replay agrees.
   */
  async function handleSacrificeWithRunnerOutcomes(
    kind: 'sac_fly' | 'sac_bunt',
    outcomes: RunnerOutcome[],
    outType: BattedOutType | null,
    scoredBeforeThirdOut: Partial<Record<1 | 2 | 3, boolean>> | undefined,
  ) {
    if (!gameState) return;
    const evaluation = evaluatePlayRunnerOutcomes(
      { kind },
      outcomes.map(({ fromBase, runnerId: _runnerId, ...choice }) => ({ fromBase, choice })),
      { outsBefore: gameState.outs, scoredBeforeThirdOut },
    );
    if (evaluation.error) {
      console.warn(`handleSacrificeWithRunnerOutcomes: refused game=${gameId}: ${evaluation.error}`);
      return;
    }
    const trajectory = outType ? trajectoryForOutType(outType) : undefined;
    const anyLinked = outcomes.some((o) => o.kind !== 'auto');
    const sacId = await recordEvent(
      kind === 'sac_fly' ? EventType.SACRIFICE_FLY : EventType.SACRIFICE_BUNT,
      gameState.inning,
      gameState.isTopOfInning,
      {
        ...halfAttribution,
        ...battedBallSlot.take(),
        ...(trajectory ? { trajectory } : {}),
        ...(anyLinked ? { rbis: evaluation.rbis } : {}),
      },
    );
    await recordLinkedRunnerOutcomes(
      sacId,
      sacrificeOutcomeOrder(outcomes, evaluation.timePlayRunners ? scoredBeforeThirdOut : undefined),
    );
  }

  async function handleOut(outType: BattedOutType) {
    if (!gameState) return;
    const trajectory = trajectoryForOutType(outType);
    const payload: OutPayload = {
      ...halfAttribution,
      ...battedBallSlot.take(),
      outType,
      ...(trajectory ? { trajectory } : {}),
    };
    await recordEvent(EventType.OUT, gameState.inning, gameState.isTopOfInning, payload);
  }

  async function handleWalk() {
    if (!gameState) return;
    await recordEvent(EventType.WALK, gameState.inning, gameState.isTopOfInning, {
      ...halfAttribution,
    });
  }

  async function handleStrikeout() {
    if (!gameState) return;
    const payload: OutPayload = {
      ...halfAttribution,
      outType: 'strikeout',
    };
    await recordEvent(EventType.STRIKEOUT, gameState.inning, gameState.isTopOfInning, payload);
  }

  async function handleError(errorBy: number) {
    if (!gameState) return;
    await recordEvent(EventType.FIELD_ERROR, gameState.inning, gameState.isTopOfInning, {
      ...halfAttribution,
      ...battedBallSlot.take(),
      errorBy,
    });
  }

  async function handleCatcherInterference() {
    if (!gameState) return;
    battedBallSlot.clear();
    await recordEvent(EventType.CATCHER_INTERFERENCE, gameState.inning, gameState.isTopOfInning, {
      ...halfAttribution,
    });
  }

  async function handleSacrificeFly() {
    if (!gameState) return;
    await recordEvent(EventType.SACRIFICE_FLY, gameState.inning, gameState.isTopOfInning, {
      ...halfAttribution,
      ...battedBallSlot.take(),
    });
  }

  async function handleSacrificeBunt() {
    if (!gameState) return;
    await recordEvent(EventType.SACRIFICE_BUNT, gameState.inning, gameState.isTopOfInning, {
      ...halfAttribution,
      ...battedBallSlot.take(),
    });
  }

  // Sacrifice path that came from the Out modal — the scorer first picked
  // a trajectory, then upgraded it to a sacrifice. We carry the trajectory
  // on the payload so the play preserves the context the scorer already
  // identified (e.g. flyout → sac fly retains FLY_BALL). trajectoryForOutType
  // is imported from PitchInput.tsx — the single source of truth for this
  // mapping, also used by handleOut above and PitchInput's post-out prompt.
  async function handleSacrificeFlyFromOut(outType: BattedOutType) {
    if (!gameState) return;
    const trajectory = trajectoryForOutType(outType);
    await recordEvent(EventType.SACRIFICE_FLY, gameState.inning, gameState.isTopOfInning, {
      ...halfAttribution,
      ...battedBallSlot.take(),
      ...(trajectory ? { trajectory } : {}),
    });
  }

  async function handleSacrificeBuntFromOut(outType: BattedOutType) {
    if (!gameState) return;
    const trajectory = trajectoryForOutType(outType);
    await recordEvent(EventType.SACRIFICE_BUNT, gameState.inning, gameState.isTopOfInning, {
      ...halfAttribution,
      ...battedBallSlot.take(),
      ...(trajectory ? { trajectory } : {}),
    });
  }

  async function handleStolenBase(fromBase: 1 | 2 | 3, runnerId: string) {
    if (!gameState) return;
    const toBase = (fromBase + 1) as 2 | 3 | 4;
    const payload: BaserunnerMovePayload = { runnerId, fromBase, toBase };
    await recordEvent(EventType.STOLEN_BASE, gameState.inning, gameState.isTopOfInning, payload);
    if (toBase === 4) {
      const scorePayload: ScorePayload = { scoringPlayerId: runnerId, rbis: 0 };
      await recordEvent(EventType.SCORE, gameState.inning, gameState.isTopOfInning, scorePayload);
    }
  }

  /**
   * Opens the fielding-sequence prompt rather than recording immediately.
   *
   * A caught stealing is a putout and is scored like one — 2-6, 2-4, 2-5 —
   * and the sequence is what a coach reads back later to see how the play
   * went. Both entry points (the runners panel and the base-tap sheet) come
   * through here, so the two cannot drift apart.
   */
  function handleCaughtStealing(fromBase: 1 | 2 | 3, runnerId: string) {
    setCaughtStealingFor({ base: fromBase, runnerId, name: runnerName(runnerId) });
  }

  async function recordCaughtStealing(
    fromBase: 1 | 2 | 3,
    runnerId: string,
    fieldingSequence: number[],
  ) {
    if (!gameState) return;
    const toBase = (fromBase + 1) as 2 | 3 | 4;
    const payload: BaserunnerMovePayload = {
      runnerId,
      fromBase,
      toBase,
      // Omitted rather than sent empty when the scorer skipped it: an absent
      // sequence means "not recorded", which an empty array would blur.
      ...(fieldingSequence.length > 0 ? { fieldingSequence } : {}),
    };
    await recordEvent(EventType.CAUGHT_STEALING, gameState.inning, gameState.isTopOfInning, payload);
    setCaughtStealingFor(null);
  }

  async function advanceAllRunnersOneBase(reason: AdvanceReason) {
    if (!gameState) return;
    // Advance runner on 3rd first (they score), then 2nd, then 1st,
    // in that order so the replay engine sees consistent base state.
    const runners: Array<{ runnerId: string; fromBase: 1 | 2 | 3 }> = [];
    if (gameState.runnersOnBase.third)  runners.push({ runnerId: gameState.runnersOnBase.third,  fromBase: 3 });
    if (gameState.runnersOnBase.second) runners.push({ runnerId: gameState.runnersOnBase.second, fromBase: 2 });
    if (gameState.runnersOnBase.first)  runners.push({ runnerId: gameState.runnersOnBase.first,  fromBase: 1 });
    for (const r of runners) {
      const toBase = (r.fromBase + 1) as 2 | 3 | 4;
      const advancePayload: BaserunnerMovePayload = {
        runnerId: r.runnerId,
        fromBase: r.fromBase,
        toBase,
        reason,
      };
      await recordEvent(EventType.BASERUNNER_ADVANCE, gameState.inning, gameState.isTopOfInning, advancePayload);
      if (toBase === 4) {
        const scorePayload: ScorePayload = { scoringPlayerId: r.runnerId, rbis: 0 };
        await recordEvent(EventType.SCORE, gameState.inning, gameState.isTopOfInning, scorePayload);
      }
    }
  }

  async function handleWildPitch() {
    if (!gameState) return;
    // Record the wild pitch as a thrown ball so pitch count, count state,
    // and the pitcher's wildPitches stat all update (pitching-stats.ts:288).
    const pitchPayload: PitchThrownPayload = {
      ...halfAttribution,
      outcome: PitchOutcome.BALL,
      isWildPitch: true,
    };
    await recordEvent(EventType.PITCH_THROWN, gameState.inning, gameState.isTopOfInning, pitchPayload);
    await advanceAllRunnersOneBase(AdvanceReason.WILD_PITCH);
  }

  async function handlePassedBall() {
    if (!gameState) return;
    // PB is a catcher misplay — pitch is thrown cleanly and catcher fails
    // to handle it. Flag the pitch so downstream consumers can distinguish
    // the underlying pitch from the mishandling that followed.
    const pitchPayload: PitchThrownPayload = {
      ...halfAttribution,
      outcome: PitchOutcome.BALL,
      isPassedBall: true,
    };
    await recordEvent(EventType.PITCH_THROWN, gameState.inning, gameState.isTopOfInning, pitchPayload);
    await advanceAllRunnersOneBase(AdvanceReason.PASSED_BALL);
  }

  async function handleFieldersChoice(runnerId: string, fromBase: 1 | 2 | 3) {
    if (!gameState) return;
    // OBR: forced runner is retired first, then batter reaches 1st without
    // being credited as a hit. deriveGameState and the stats modules
    // handle the pair via BASERUNNER_OUT removing the runner and
    // HIT(fieldersChoice=true) advancing any remaining runners.
    await recordEvent(EventType.BASERUNNER_OUT, gameState.inning, gameState.isTopOfInning, {
      runnerId,
      fromBase,
      ...pitcherAttribution,
    });
    const hitPayload: HitPayload = {
      ...halfAttribution,
      ...battedBallSlot.take(),
      hitType: HitType.SINGLE,
      fieldersChoice: true,
    };
    await recordEvent(EventType.HIT, gameState.inning, gameState.isTopOfInning, hitPayload);
  }

  /**
   * Runner thrown out advancing during a play (e.g., on a hit, sac fly,
   * wild pitch). Standalone BASERUNNER_OUT — the play itself is recorded
   * separately. game-state.ts removes the runner from the base and
   * increments outs; stats modules count it as an out without crediting CS,
   * and fielding-stats credits the putout order when the scorer entered one.
   */
  async function handleRunnerOut(runnerId: string, fromBase: 1 | 2 | 3, fieldingSequence: number[]) {
    if (!gameState) return;
    await recordEvent(EventType.BASERUNNER_OUT, gameState.inning, gameState.isTopOfInning, {
      runnerId,
      fromBase,
      ...pitcherAttribution,
      // Omitted rather than sent empty when skipped: absent means "not recorded".
      ...(fieldingSequence.length > 0 ? { fieldingSequence } : {}),
    });
  }

  // Set synchronously on entry, before any await, so a second Submit tap that
  // lands while the first start is still writing cannot slip past the
  // persisted-GAME_START check below (both would read "not started").
  const startingGameRef = useRef(false);
  // A new opponent pitcher saved by a start attempt that was then refused:
  // a retry with the same entry reuses them instead of saving a second
  // player. Cleared whenever the wizard closes.
  const savedOpponentStarterRef = useRef<{ key: string; opponentPlayerId: string } | null>(null);
  useEffect(() => {
    if (!showLineupModal) savedOpponentStarterRef.current = null;
  }, [showLineupModal]);

  async function handleStartGame(
    pitcherId: string,
    battingOrder: string[],
    tracking: { pitchType: boolean; pitchLocation: boolean; hitLocation: boolean },
    opponentPitcher: OpponentPitcherChoice,
  ) {
    if (!gameState) return;
    if (startingGameRef.current) return;
    startingGameRef.current = true;
    try {
      await startGameOnce(pitcherId, battingOrder, tracking, opponentPitcher);
    } finally {
      startingGameRef.current = false;
    }
  }

  async function startGameOnce(
    pitcherId: string,
    battingOrder: string[],
    tracking: { pitchType: boolean; pitchLocation: boolean; hitLocation: boolean },
    opponentPitcher: OpponentPitcherChoice,
  ) {
    if (!gameState) return;
    // A game starts once. A second GAME_START is not a lineup edit — it
    // re-seeds the pitcher and leadoff mid-game, and every replay from then
    // on reads a different game than the one that was scored. Mid-game
    // changes are substitutions and pitching changes, which the event log
    // needs for compliance. Checked against the persisted log rather than
    // the rendered `events`, which can lag the write that just happened.
    try {
      const persisted = await fetchGameEventsForGame(
        database.get<WdbGameEvent>('game_events'),
        gameId,
      );
      if (hasStartedSinceLastReset(persisted)) {
        console.warn(`handleStartGame: refused second GAME_START game=${gameId}`);
        setShowLineupModal(false);
        Alert.alert(
          'Game already started',
          'This game has already begun. Use substitutions or a pitching change to change the lineup.',
        );
        return;
      }
    } catch (err) {
      console.warn(`handleStartGame: checking for an existing GAME_START failed game=${gameId}:`, err);
      Alert.alert("Couldn't start the game", 'Could not read this game on the device. Try again.');
      return;
    }
    // `isHome` is derived from the async-resolved Game row and defaults to
    // true before it loads. Block starting until the row is present so a road
    // game can't seed the home* lineup slots by mistake.
    if (!game) {
      console.warn(`handleStartGame: game row not loaded yet game=${gameId}`);
      Alert.alert('Game still loading', 'Try again once the local game record has loaded.');
      return;
    }
    // Which team are we scoring? `isHome` comes from the resolved Game row's
    // locationType / neutralHomeTeam so road games seed the away* lineup
    // slots instead of misattributing to home*. The order is the source of
    // truth; the leadoff written into GAME_START is derived from slot 1 —
    // same keys the web scorer writes (and deriveGameState reads), so either
    // client can read the other's games.

    // Plan the game_lineups rewrite *before* touching GAME_START — the "+
    // Guest" toolbar button isn't gated on game status, so a guest can
    // already occupy one of the slots this order is about to claim. Read the
    // current rows fresh (not the reactive `observedLineupRows`, which can
    // lag a beat behind a guest just added) and hand them to the same
    // pure decision the dedicated Lineup screen's guestCollision guard
    // makes, so the coach is told and gets to choose instead of the sync
    // engine silently renumbering — or dropping — a starter later.
    //
    // The saved lineup submitted as it is (Start game from "Lineup set") is
    // not rewritten: its rows are already the lineup, guests keep their
    // slots, and GAME_START's leadoff is whoever holds slot 1.
    let lineupPlan: ReturnType<typeof planLineupReplacement> | null;
    let payloadOrder: readonly string[] = battingOrder;
    try {
      const existingLineupModels = await database
        .get<GameLineup>('game_lineups')
        .query(Q.where('game_remote_id', gameId))
        .fetch();
      const existingRows: ExistingLineupRow[] = existingLineupModels.map((row) => ({
        playerRemoteId: row.playerRemoteId,
        battingOrder: row.battingOrder ?? null,
        startingPosition: row.startingPosition ?? null,
        isGuest: row.isGuest,
      }));
      const saved = savedLineupForStart({ rows: existingRows, rosterIds: roster.map((player) => player.id) });
      if (isSavedLineupUnchanged(saved, pitcherId, battingOrder)) {
        lineupPlan = null;
        payloadOrder = saved.slottedOrder;
      } else {
        lineupPlan = planLineupReplacement(existingRows, gameId, battingOrder, pitcherId);
      }
    } catch (err) {
      console.warn(`handleStartGame: reading existing lineup rows failed game=${gameId}:`, err);
      Alert.alert(
        "Couldn't start the game",
        'Could not read the current lineup on this device. Try again.',
      );
      return;
    }
    if (lineupPlan && lineupPlan.guestSlotCollisions.length > 0) {
      const slots = lineupPlan.guestSlotCollisions;
      const plural = slots.length > 1;
      Alert.alert(
        `Slot${plural ? 's' : ''} ${slots.join(', ')} already taken by a guest`,
        `A guest player already holds batting order slot${plural ? 's' : ''} ${slots.join(', ')}. ` +
          'Remove the guest, or set the lineup from the Lineup screen instead, before starting the game.',
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Open Lineup',
            onPress: () =>
              router.push({ pathname: '/(tabs)/schedule/games/[gameId]/lineup', params: { gameId } }),
          },
        ],
      );
      return;
    }

    // Their starting pitcher is required: without it their first half's
    // pitches are attributed to nobody. Resolved last, after every check that
    // can refuse the start, because a new pitcher is saved to their roster
    // here (and a game with no opponent team gets one, online).
    const newStarterKey = opponentPitcher.kind === 'new' ? JSON.stringify(opponentPitcher) : null;
    const reusedStarter =
      newStarterKey !== null && savedOpponentStarterRef.current?.key === newStarterKey
        ? savedOpponentStarterRef.current.opponentPlayerId
        : null;
    const opponentStarter = reusedStarter
      ? ({ ok: true, opponentPlayerId: reusedStarter } as const)
      : await resolveOpponentStartingPitcher(opponentPitcher, {
          opponentTeamId: game.opponentTeamId ?? null,
          leagueGameId: game.leagueGameId ?? null,
          canWriteOpponentRoster: gameTeamMembership ? isCoachRole(gameTeamMembership.role) : false,
          addLocalPitcher: addNewOpponentPitcher,
          addServerPitcher: async (fields) => (await addOpponentStartingPitcher(gameId, fields)).opponentPlayerId,
          describeServerError: describeAddPitcherError,
        });
    if (!opponentStarter.ok) {
      Alert.alert("Their starting pitcher wasn't saved", opponentStarter.message);
      return;
    }
    if (newStarterKey !== null) {
      savedOpponentStarterRef.current = { key: newStarterKey, opponentPlayerId: opponentStarter.opponentPlayerId };
    }
    // A pitcher (or team) added on the server reaches the device on the next
    // pull, which the start's own lineup and event writes trigger.

    const payload = buildGameStartPayload({
      isHome,
      pitcherId,
      opponentPitcherId: opponentStarter.opponentPlayerId,
      battingOrder: payloadOrder,
      tracking,
      plan: planTracking,
    });
    if (!gameScoringSettings.isTournament) {
    try {
      await recordEvent(EventType.GAME_START, gameState.inning, gameState.isTopOfInning, payload);
    } catch (err) {
      // Without this the modal just sat there with no explanation — the
      // scorer has no way to tell a failed start from an unresponsive tap.
      console.warn(`handleStartGame: recording GAME_START failed game=${gameId}:`, err);
      Alert.alert(
        "Couldn't start the game",
        'The starting lineup was not saved. Check your connection and try again.',
      );
      return;
    }
    }

    // Write the batting order into game_lineups through the existing
    // offline-first path (prepareLineupRow), so the rows sync two-way via
    // lineup-sync.ts and the order rail / due-batter rotation have a lineup
    // to read — the whole point of this wizard, not just GAME_START's
    // slot-1 leadoff. Existing non-guest rows are replaced (soft-deleted,
    // like the dedicated lineup screen's save) so re-running the wizard
    // (e.g. a retry after this fails) can't leave duplicate/stale slots.
    // `lineupPlan.rowsToCreate` already preserves any starting_position a
    // returning player had (e.g. set on the Lineup screen) instead of
    // nulling it out — see planLineupReplacement/buildBattingOrderLineupRows.
    // Skipped (lineupPlan null) when the saved lineup starts as it is.
    if (lineupPlan) try {
      const rowsToCreate = lineupPlan.rowsToCreate;
      await database.write(async () => {
        const collection = database.get<GameLineup>('game_lineups');
        const existing = await collection
          .query(Q.where('game_remote_id', gameId), Q.where('is_guest', false))
          .fetch();
        const now = Date.now();
        for (const row of existing) {
          await row.update((r) => {
            r.updatedAt = now;
          });
          await row.markAsDeleted();
        }
        await database.batch(...rowsToCreate.map(prepareLineupRow));
      });
      if (!gameScoringSettings.isTournament) triggerSync().catch((err) =>
        console.warn(`handleStartGame: lineup sync trigger failed game=${gameId}:`, err),
      );
    } catch (err) {
      // Non-fatal: GAME_START already recorded, so the game still starts and
      // the leadoff still attributes correctly. Without a lineup, though,
      // the order rail reads empty from batter two on — surface it.
      console.warn(`handleStartGame: writing game_lineups failed game=${gameId}:`, err);
      Alert.alert(
        'Lineup not saved',
        gameScoringSettings.isTournament
          ? 'The tournament game has not started. Save its batting order on this device and try again.'
          : "The game started, but the batting order couldn't be saved on this device. Set it from the Lineup screen.",
      );
      if (gameScoringSettings.isTournament) return;
    }
    if (gameScoringSettings.isTournament) {
      try {
        await recordEvent(EventType.GAME_START, gameState.inning, gameState.isTopOfInning, payload);
      } catch (error) {
        console.warn(`Tournament start could not be saved game=${gameId}:`, error);
        Alert.alert('Game not started', 'The lineup is saved. Try starting the game again.');
        return;
      }
    }
    // Reflect the transition locally right away (list badge); the server
    // flips via fn_start_game in the sync engine's lifecycle scan.
    if (game && game.status === 'scheduled') {
      try {
        await database.write(async () => {
          await game.update((g) => {
            g.status = 'in_progress';
          });
        });
      } catch (err) {
        console.warn(`Start Game local status write failed game=${gameId}:`, err);
      }
    }
    setShowLineupModal(false);
  }

  // ─── Inning advancement ─────────────────────────────────────────────────
  // deriveGameState never auto-flips the half at 3 outs — the scorer
  // confirms via the 3-outs prompt (or the End Inning control for early
  // switches like a run cap or time limit). Empty payload matches web.
  const nextHalfLabel = gameState
    ? gameState.isTopOfInning
      ? `Bottom ${gameState.inning}`
      : `Top ${gameState.inning + 1}`
    : '';

  async function handleInningChange() {
    if (!gameState) return;
    await recordEvent(EventType.INNING_CHANGE, gameState.inning, gameState.isTopOfInning, {});
  }

  function confirmInningChange() {
    if (!gameState) return;
    Alert.alert(
      'End half-inning?',
      `Switch sides and start the ${nextHalfLabel} with ${gameState.outs} out${gameState.outs === 1 ? '' : 's'} recorded.`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Switch sides', onPress: () => { handleInningChange().catch(console.warn); } },
      ],
    );
  }

  // ─── End game ───────────────────────────────────────────────────────────
  // Works fully offline: records GAME_END + marks the local games row
  // completed. Server-side finalization (status/scores, dual-scorekeeper
  // reconciliation, league snapshots) runs via the sync engine's lifecycle
  // scan once connectivity returns — no web visit needed.
  async function handleEndGame() {
    if (!gameState || !lineScore) return;
    await recordEvent(EventType.GAME_END, gameState.inning, gameState.isTopOfInning, {
      homeScore: lineScore.homeRuns,
      awayScore: lineScore.awayRuns,
    });
    if (game) {
      try {
        await database.write(async () => {
          await game.update((g) => {
            g.status = 'completed';
            g.homeScore = lineScore.homeRuns;
            g.awayScore = lineScore.awayRuns;
          });
        });
      } catch (err) {
        // The GAME_END event is authoritative (score screen keys off
        // gameState.isFinal); a stale list badge self-heals after finalize.
        console.warn(`End Game local status write failed game=${gameId}:`, err);
      }
    }
    triggerSync().catch(console.warn);
  }

  function confirmEndGame() {
    if (!gameState || !lineScore) return;
    const scoreLine = `Final score ${lineScore.homeRuns}–${lineScore.awayRuns}.`;
    Alert.alert(
      'End game?',
      finalizeStatus.alertBody(scoreLine),
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'End Game', style: 'destructive', onPress: () => { handleEndGame().catch(console.warn); } },
      ],
    );
  }

  async function handlePitchingChange(newPitcherId: string) {
    if (!gameState) return;
    const payload: PitchingChangePayload = {
      newPitcherId,
      // Our own pitcher, not the reducer's: an opponent change made this half
      // leaves the reducer pointing at their pitcher.
      outgoingPitcherId: ourPitcherId ?? currentPitcherId,
    };
    await recordEvent(EventType.PITCHING_CHANGE, gameState.inning, gameState.isTopOfInning, payload);
  }

  /**
   * Record their pitching change: pick from their roster, or add a player
   * nobody can name (an unknown player on a league game, as for batters).
   * Only the opponent_players row is written — a pitcher joins no batting order.
   */
  async function handleChangeOpponentPitcher(input:
    | { kind: 'roster'; opponentPlayerId: string }
    | { kind: 'new'; firstName: string; lastName: string; jerseyNumber: string }
  ): Promise<string | null> {
    if (!gameState) return 'The game is still loading.';
    let newPitcherId: string;
    if (input.kind === 'roster') {
      newPitcherId = input.opponentPlayerId;
    } else {
      if (!game?.opponentTeamId) return 'This game has no opponent team on file.';
      const created = await addNewOpponentPitcher({
        opponentTeamId: game.opponentTeamId,
        firstName: input.firstName,
        lastName: input.lastName,
        jerseyNumber: input.jerseyNumber,
        placeholderGameId: game.leagueGameId,
      });
      if (!created.ok) return created.message;
      newPitcherId = created.opponentPlayerId;
    }
    const payload: PitchingChangePayload = {
      newPitcherId,
      ...(opponentPitcherId ? { outgoingPitcherId: opponentPitcherId } : {}),
      isOpponentChange: true,
    };
    await recordEvent(EventType.PITCHING_CHANGE, gameState.inning, gameState.isTopOfInning, payload);
    setShowChangeOpponentPitcher(false);
    triggerSync().catch(() => {});
    return null;
  }

  async function handlePinchHitter(newBatterId: string) {
    if (!gameState) return;
    const payload: SubstitutionPayload = {
      inPlayerId: newBatterId,
      // Replace the effective batter (due-batter derivation / override), so
      // activeTeamOrder folds the sub into the right lineup slot.
      outPlayerId: ourBatterId ?? undefined,
      substitutionType: SubstitutionType.PINCH_HITTER,
    };
    await recordEvent(EventType.SUBSTITUTION, gameState.inning, gameState.isTopOfInning, payload);
  }

  async function handleDefensiveSub(outPlayerId: string, inPlayerId: string, newPosition?: string) {
    if (!gameState) return;
    const payload: SubstitutionPayload = {
      inPlayerId,
      outPlayerId,
      substitutionType: SubstitutionType.DEFENSIVE,
      ...(newPosition ? { newPosition } : {}),
    };
    await recordEvent(EventType.SUBSTITUTION, gameState.inning, gameState.isTopOfInning, payload);
  }

  async function handlePositionChange(playerId: string, newPosition: string) {
    if (!gameState) return;
    // Position change keeps the same player on the field; we model it as a
    // SUBSTITUTION with substitutionType=position_change. inPlayerId is the
    // same player (no roster change), so we mirror the convention used by the
    // web ScoringBoard: inPlayerId === outPlayerId === the moving player.
    const payload: SubstitutionPayload = {
      inPlayerId: playerId,
      outPlayerId: playerId,
      substitutionType: SubstitutionType.POSITION_CHANGE,
      newPosition,
    };
    await recordEvent(EventType.SUBSTITUTION, gameState.inning, gameState.isTopOfInning, payload);
  }

  /**
   * Add a batter to the END of the order mid-game. Late arrival, courtesy
   * player, or "everyone bats" lineup extension. The new slot lands at
   * (current max batting_order) + 1; we emit a SUBSTITUTION event for live
   * replay AND create a local game_lineups row so MaxPreps export, season
   * stats, and post-game queries pick the new batter up once it syncs.
   */
  /**
   * Returns null on success, or the reason it could not add the batter.
   * The caller surfaces that: silently closing the modal made a full order
   * look like a successful add.
   */
  async function handleAddBatter(newBatterId: string): Promise<string | null> {
    if (!gameState) return 'The game is still loading.';
    if (!lineupLoaded) return 'The lineup is still loading.';
    if (lineupChangeLockRef.current) return 'A lineup change is already being saved.';
    if (!midGameExtensionAllowed) return 'The game rules do not allow lineup extension.';
    if (!betweenPlateAppearances) {
      return 'Finish the current plate appearance before extending the lineup.';
    }
    if (activeTeamOrder.slots.length >= maxBatters) {
      return `The order is full at ${maxBatters} batters.`;
    }
    if (maxRecordedOrder >= 30) return 'The order cannot exceed 30 batting slots.';
    return withLineupChangeLock<string | null>(lineupChangeLockRef, async () => {
      // Don't add anyone until the lineup observation has fired — computing
      // currentMax=0 against an unloaded lineup would collide with the real
      // slot-1 occupant.
      // Build the set of player ids already in the BATTING ORDER (bench rows
      // with a null order — e.g. a non-batting pitcher under DH rules — stay
      // addable), including pending in-game LINEUP_EXTENSION events that
      // haven't been reflected in the local rows yet (defense-in-depth against
      // picker filter bypass / two rapid taps).
      const recent = await database.get<WdbGameEvent>('game_events')
        .query(Q.where('game_remote_id', gameId), Q.sortBy('sequence_number', Q.asc)).fetch();
      const history = getLineupExtensionHistory(
        lineupRows.filter((row) => row.batting_order != null).map((row) => ({ playerId: row.player_id, battingOrder: row.batting_order! })),
        recent.map((event) => ({ id: event.remoteId, eventType: event.eventType as EventType, payload: event.payload })),
      );
      const activePlayerIds = history.playerIds;
      const currentMax = history.maxRecordedPosition;

      // DB check constraint caps batting_order at 30 and the league cap may be
      // tighter. Bail before emitting an event that the persistence layer would
      // reject; the SUBSTITUTION would still land in the event log and diverge
      // replay from the DB state.
      if (activePlayerIds.has(newBatterId)) return 'That player is already in the order.';
      const extensionError = lineupExtensionError({ activeCount: activeTeamOrder.slots.length, maxBatters, maxRecordedPosition: currentMax });
      if (extensionError) return extensionError;

      const battingOrderPosition = currentMax + 1;

      const payload: SubstitutionPayload = {
        inPlayerId: newBatterId,
        substitutionType: SubstitutionType.LINEUP_EXTENSION,
        battingOrderPosition,
      };
      await recordEvent(EventType.SUBSTITUTION, gameState.inning, gameState.isTopOfInning, payload);

      // Tournament projections are created only after the server accepts the event.
      // The event already supplies the slot for offline replay.
      if (gameScoringSettings.isTournament) return null;

      // Persist the new batter to the local game_lineups mirror so post-game
      // consumers (MaxPreps export, season-stat rollups) see them alongside the
      // pre-game starters once the sync engine pushes it. A player may already
      // have a bench row (null batting order — e.g. a non-batting pitcher);
      // unique(game_id, player_id) forbids a second row, so that row is UPDATED
      // into the order instead. Offline-first like everything else on this
      // screen; the SUBSTITUTION event above remains the authoritative source
      // for live state and the shared stats derivers.
      try {
        const existingRow = observedLineupRows.find((row) => row.playerRemoteId === newBatterId);
        if (existingRow) {
          await database.write(async () => {
            await existingRow.update((r) => {
              r.battingOrder = battingOrderPosition;
              r.updatedAt = Date.now();
            });
          });
        } else {
          await addLineupRow({
            gameRemoteId: gameId,
            playerRemoteId: newBatterId,
            battingOrder: battingOrderPosition,
            isStarter: false,
            isGuest: false,
            countTowardStats: true,
          });
        }
      } catch (err) {
        // The SUBSTITUTION event above already keeps live play correct; log
        // with context so a missing post-game lineup row can be traced.
        console.warn(
          `Add Batter lineup row write failed game=${gameId} player=${newBatterId}:`,
          err,
        );
      }
      triggerSync().catch(console.warn);
      // The batter is in the order either way — the SUBSTITUTION event is the
      // authoritative source for live play, and the mirror row is a
      // convenience for post-game consumers. A failed mirror write is logged,
      // not reported to the scorer as a failed add.
      return null;
    }, 'A lineup change is already being saved.');
  }

  async function handleContractBatter(slot: { playerId: string; battingOrder: number }, forOpponent = false) {
    // A league game has no frozen tournament rules (settings stay null); it
    // drops under the league's own setting once the game's rules are known.
    if (!gameState || gameScoringSettings.status !== 'ready' || lineupChangeLockRef.current) return;
    if (gameScoringSettings.isTournament && !gameScoringSettings.settings) return;
    const reason = validateLineupContraction({
      slot,
      settings: leagueSettings,
      runnersOnBase: gameState
        ? Object.values(gameState.runnersOnBase).filter((id): id is string => id !== null)
        : [],
      betweenPlateAppearances,
    });
    if (reason || (forOpponent ? activeOpponentOrder : activeTeamOrder).slots.length <= 1) return;

    lineupChangeLockRef.current = true;
    try {
      await recordEvent(EventType.SUBSTITUTION, gameState.inning, gameState.isTopOfInning, {
        substitutionType: SubstitutionType.LINEUP_CONTRACTION,
        outPlayerId: slot.playerId,
        battingOrderPosition: slot.battingOrder,
        removedBattingOrderPosition: slot.battingOrder,
        isOpponentSubstitution: forOpponent,
      });
      setShowRemoveBatter(false);
    } finally {
      lineupChangeLockRef.current = false;
    }
  }

  /** Pass the batter at the plate with no plate appearance; he keeps his slot. */
  async function handleSkipBatter() {
    if (!gameState || !plateBatterSlot || skipError || lineupChangeLockRef.current) return;
    lineupChangeLockRef.current = true;
    try {
      await recordEvent(EventType.BATTER_SKIPPED, gameState.inning, gameState.isTopOfInning, {
        skippedPlayerId: plateBatterSlot.playerId,
        battingOrderPosition: plateBatterSlot.battingOrder,
      });
    } finally {
      lineupChangeLockRef.current = false;
    }
  }

  /**
   * The due empty spot: accept the automatic out (an out for the defense,
   * the catcher's putout, on the pitcher's innings) or pass the spot.
   */
  async function handleEmptySpot(acceptOut: boolean) {
    if (!gameState || sideDueVacancyIndex === null || !betweenPlateAppearances || lineupChangeLockRef.current) return;
    lineupChangeLockRef.current = true;
    try {
      if (acceptOut) {
        await recordEvent(EventType.AUTOMATIC_OUT, gameState.inning, gameState.isTopOfInning, {
          vacancyIndex: sideDueVacancyIndex,
          ...pitcherAttribution,
          fieldingSequence: [2],
        });
      } else {
        await recordEvent(EventType.BATTER_SKIPPED, gameState.inning, gameState.isTopOfInning, {
          vacancyIndex: sideDueVacancyIndex,
        });
      }
    } finally {
      lineupChangeLockRef.current = false;
    }
  }

  /**
   * Voids ANY event from the game's full history — not just the most recent
   * one — by appending EVENT_VOIDED event(s) that target it. `game_events`
   * is append-only: this never updates or deletes the original row. Voiding
   * a parent play cascades to its linked BASERUNNER_OUT / BASERUNNER_ADVANCE
   * events (same cascade `handleUndo` has always used, now shared via
   * `voidEventCascade`), and voiding an already-voided event is a no-op.
   *
   * Queries the full event history (no trailing window) rather than reusing
   * `rawEvents` state, via `fetchGameEventsForGame` (fetch-game-events.ts) —
   * the target, and any linked children it may cascade to, can sit many
   * innings back, arbitrarily far from the tail of the log, and a fresh
   * query guarantees we see anything just written this tick. The query and
   * the WDB→shared field mapping live in that module (not inlined here) so
   * they're directly testable against a fake collection — see
   * fetch-game-events.test.ts. Used both as the Undo button's
   * implementation (see `handleUndo` below) and as the play feed's per-row
   * Void action.
   */
  async function voidEvent(eventId: string): Promise<void> {
    if (!gameState) return;
    const eventsCollection = database.get<WdbGameEvent>('game_events');
    const sharedEvents = await fetchGameEventsForGame(eventsCollection, gameId);
    await voidEventCascade(eventId, sharedEvents, {
      recordVoid: (payload: EventVoidedPayload) =>
        recordEvent(EventType.EVENT_VOIDED, gameState.inning, gameState.isTopOfInning, payload),
    });
  }

  async function cancelRejectedLineupChange() {
    if (!rejectedChange || rejectedChange.eventType !== EventType.SUBSTITUTION || !gameState || lineupChangeLockRef.current) return;
    lineupChangeLockRef.current = true;
    try {
      if (!rawEvents.some((event) => event.eventType === EventType.EVENT_VOIDED
        && (event.payload as EventVoidedPayload).voidedEventId === rejectedChange.eventId)) {
        await recordEvent(EventType.EVENT_VOIDED, gameState.inning, gameState.isTopOfInning, {
          voidedEventId: rejectedChange.eventId,
          voidedSequenceNumber: rejectedChange.sequenceNumber,
          cancelledBeforeSync: true,
        });
      }
      await triggerSync();
    } catch (error) {
      console.warn(`Could not cancel rejected lineup change game=${gameId}:`, error);
      Alert.alert('Cancellation not saved', 'The original change is still on this device. Please try again.');
    } finally {
      lineupChangeLockRef.current = false;
    }
  }

  // Only scan this far back when searching for an event to void. Typical
  // scorer Undo use lives within the last few events; a 64-event trailing
  // window covers well over an inning of activity while keeping the query
  // bounded. If no undoable event is found in the window, the button is a
  // no-op (rather than scanning thousands of events from earlier innings).
  const UNDO_WINDOW = 64;

  async function handleUndo() {
    if (!gameState) return;
    const eventsCollection = database.get<WdbGameEvent>('game_events');
    const recent = await eventsCollection
      .query(
        Q.where('game_remote_id', gameId),
        Q.sortBy('sequence_number', Q.desc),
        Q.take(UNDO_WINDOW),
      )
      .fetch();

    // Build the set of event IDs targeted by any EVENT_VOIDED in the
    // window so we skip already-voided events on the walk-back. We do
    // NOT attempt to handle "un-undo" (voiding a void to restore the
    // original) here because event-filters.ts doesn't add EVENT_VOIDED
    // rows to the replay accumulator, so voiding a void is a no-op at
    // replay time — treating it as a restore here would make the scorer
    // see different state than the stats modules.
    const voidedIds = new Set<string>();
    for (const e of recent) {
      if (e.eventType === EventType.EVENT_VOIDED) {
        const payload = e.payload as { voidedEventId?: string };
        if (payload.voidedEventId) voidedIds.add(payload.voidedEventId);
      }
    }

    // Already sorted descending, so iterate forward to find the most
    // recent non-correction, non-voided event, then hand off to voidEvent —
    // which performs the actual cascade-void (parent + any linked
    // BASERUNNER_OUT / BASERUNNER_ADVANCE) — so Undo and the play feed's
    // per-row Void action share one implementation.
    for (const e of recent) {
      if (e.eventType === EventType.EVENT_VOIDED) continue;
      if (e.eventType === EventType.PITCH_REVERTED) continue;
      if (voidedIds.has(e.remoteId)) continue;
      await voidEvent(e.remoteId);
      return;
    }
  }

  async function handlePinchRunner(fromBase: 1 | 2 | 3, outRunnerId: string, inRunnerId: string) {
    if (!gameState) return;
    const payload: SubstitutionPayload = {
      inPlayerId: inRunnerId,
      outPlayerId: outRunnerId,
      substitutionType: SubstitutionType.PINCH_RUNNER,
      runnerBase: fromBase,
    };
    await recordEvent(EventType.SUBSTITUTION, gameState.inning, gameState.isTopOfInning, payload);
  }

  // Courtesy runner (LL/HS): pinch-runs for the catcher/pitcher without burning
  // a regular substitution. Gated on the league setting; wired into
  // BaserunnerDisplay only when enabled.
  async function handleCourtesyRunner(fromBase: 1 | 2 | 3, outRunnerId: string, inRunnerId: string) {
    if (!gameState) return;
    const payload: SubstitutionPayload = {
      inPlayerId: inRunnerId,
      outPlayerId: outRunnerId,
      substitutionType: SubstitutionType.COURTESY_RUNNER,
      runnerBase: fromBase,
    };
    await recordEvent(EventType.SUBSTITUTION, gameState.inning, gameState.isTopOfInning, payload);
  }

  async function handlePickoffOut(fromBase: 1 | 2 | 3, runnerId: string) {
    await handlePickoff(fromBase, runnerId, 'out');
  }

  /**
   * A pickoff throw has three results worth recording, and only one of them
   * retires the runner.
   *
   * 'error' is written as a safe pickoff plus a linked BASERUNNER_ADVANCE
   * rather than a new PickoffPayload outcome. The runner genuinely was safe —
   * the throw did not retire him — and the advance then runs through the
   * same path as every other error advance, including scoring from third.
   * Five separate consumers branch on a pickoff's outcome (the engine, the
   * line score, pitching stats, the history tree and the live ticker); a new
   * value there would have to be taught to all of them, and any one missed
   * would put the derived state quietly out of step with the engine.
   */
  async function handlePickoff(
    fromBase: 1 | 2 | 3,
    runnerId: string,
    outcome: 'safe' | 'out' | 'error',
  ) {
    if (!gameState) return;
    const payload: PickoffPayload = {
      runnerId,
      base: fromBase,
      ...pitcherAttribution,
      outcome: outcome === 'out' ? 'out' : 'safe',
    };
    const pickoffEventId = await recordEvent(
      EventType.PICKOFF_ATTEMPT,
      gameState.inning,
      gameState.isTopOfInning,
      payload,
    );

    if (outcome !== 'error') return;

    const toBase = (fromBase + 1) as 2 | 3 | 4;
    const advance: BaserunnerMovePayload = {
      runnerId,
      fromBase,
      toBase,
      reason: AdvanceReason.ERROR,
      relatedEventId: pickoffEventId,
    };
    await recordEvent(
      EventType.BASERUNNER_ADVANCE,
      gameState.inning,
      gameState.isTopOfInning,
      advance,
    );
    if (toBase === 4) {
      const scorePayload: ScorePayload = { scoringPlayerId: runnerId, rbis: 0 };
      await recordEvent(EventType.SCORE, gameState.inning, gameState.isTopOfInning, scorePayload);
    }
  }

  async function handleBalk() {
    if (!gameState) return;
    await recordEvent(EventType.BALK, gameState.inning, gameState.isTopOfInning, {
      ...pitcherAttribution,
    });
    // Per OBR 6.02(a) all runners advance one base on a balk. The BALK
    // replay handler shifts r1→r2, r2→r3; the runner previously on
    // third scores via a SCORE event (OBR 9.04(b)(5): no RBI on a balk).
    const thirdRunner = gameState.runnersOnBase.third;
    if (thirdRunner) {
      const scorePayload: ScorePayload = { scoringPlayerId: thirdRunner, rbis: 0 };
      await recordEvent(EventType.SCORE, gameState.inning, gameState.isTopOfInning, scorePayload);
    }
  }

  async function handleDoublePlay(runnerOut: DoublePlayPick | null) {
    if (!gameState) return;
    // The scorer said whether the ball was caught (a caught ball forces
    // nobody) and, with a runner left on 3rd, whether he scored. The double
    // play carries it all, so every replay moves the forced runners up (6-4-3
    // with runners on 1st and 2nd: the runner from 2nd takes 3rd) and credits
    // any run with the runner's own state, without an RBI (OBR 9.04(b)(1)).
    const runnerFields = runnerOut
      ? doublePlayRunnerFields(
          gameState.runnersOnBase,
          runnerOut.base,
          !runnerOut.ballCaught,
          runnerOut.runnerFromThirdScored,
        )
      : {};
    await recordEvent(EventType.DOUBLE_PLAY, gameState.inning, gameState.isTopOfInning, {
      ...halfAttribution,
      ...battedBallSlot.take(),
      ...(runnerOut ? { runnerOutId: runnerOut.runnerId } : {}),
      ...runnerFields,
    });
  }

  async function handleTriplePlay() {
    if (!gameState) return;
    await recordEvent(EventType.TRIPLE_PLAY, gameState.inning, gameState.isTopOfInning, {
      ...halfAttribution,
      ...battedBallSlot.take(),
    });
  }

  async function handleRunnerAdvance(fromBase: 1 | 2 | 3, runnerId: string, reason: AdvanceReason) {
    if (!gameState) return;
    const toBase = (fromBase + 1) as 2 | 3 | 4;
    const payload: BaserunnerMovePayload = { runnerId, fromBase, toBase, reason };
    await recordEvent(EventType.BASERUNNER_ADVANCE, gameState.inning, gameState.isTopOfInning, payload);
    if (toBase === 4) {
      const scorePayload: ScorePayload = { scoringPlayerId: runnerId, rbis: 0 };
      await recordEvent(EventType.SCORE, gameState.inning, gameState.isTopOfInning, scorePayload);
    }
  }

  async function handleDroppedThirdStrike(details: {
    outcome: DroppedThirdStrikeOutcome;
    fieldingSequence?: number[];
    errorBy?: number;
    isWildPitch?: boolean;
  }) {
    if (!gameState) return;
    const payload: DroppedThirdStrikePayload = {
      ...halfAttribution,
      outcome: details.outcome,
      fieldingSequence: details.fieldingSequence,
      errorBy: details.errorBy,
      isWildPitch: details.isWildPitch,
    };
    await recordEvent(EventType.DROPPED_THIRD_STRIKE, gameState.inning, gameState.isTopOfInning, payload);
  }

  // Runners currently on base — passed to PitchInput for the FC picker.
  // Memoised on the three runner IDs so a new array identity only
  // propagates when the underlying state actually changes; otherwise
  // PitchInput gets the same reference across re-renders.
  const firstRunner = gameState?.runnersOnBase.first ?? null;
  const secondRunner = gameState?.runnersOnBase.second ?? null;
  const thirdRunner = gameState?.runnersOnBase.third ?? null;
  const runnersOnBase = useMemo<{ base: 1 | 2 | 3; runnerId: string }[]>(() => {
    const out: { base: 1 | 2 | 3; runnerId: string }[] = [];
    if (firstRunner)  out.push({ base: 1, runnerId: firstRunner });
    if (secondRunner) out.push({ base: 2, runnerId: secondRunner });
    if (thirdRunner)  out.push({ base: 3, runnerId: thirdRunner });
    return out;
  }, [firstRunner, secondRunner, thirdRunner]);

  // ─── Naming the runners ──────────────────────────────────────────────────
  // A runner id is one of ours, one of the opponent's, or — for an opponent
  // half scored without their order entered — a stand-in the engine minted to
  // hold the base. The two id spaces are disjoint, so trying each in turn is
  // unambiguous; the stand-in matches nothing and stays deliberately unnamed
  // rather than borrowing someone else's name.
  const runnerIdentity = useMemo(() => {
    const m = new Map<string, { name: string; short: string }>();
    for (const p of roster) {
      m.set(p.id, {
        name: p.jerseyNumber != null ? `#${p.jerseyNumber} ${p.name}` : p.name,
        short: p.jerseyNumber != null ? String(p.jerseyNumber) : initialsOf(p.name),
      });
    }
    for (const s of opponentSlots) {
      m.set(s.playerId, {
        name: s.name,
        short: s.jerseyNumber || String(s.battingOrder),
      });
    }
    return m;
  }, [roster, opponentSlots]);

  const runnerName = (id: string) =>
    runnerIdentity.get(id)?.name ?? nameById.get(id) ?? extraNames[id] ?? 'Unnamed runner';
  const runnerShortLabel = (id: string) => {
    const known = runnerIdentity.get(id)?.short;
    if (known) return known;
    const fallback = nameById.get(id) ?? extraNames[id];
    return fallback ? initialsOf(fallback) : '•';
  };
  const namedRunners = useMemo(
    () =>
      // Lead runner first: that is the one a coach decides about.
      [...runnersOnBase]
        .sort((a, b) => b.base - a.base)
        .map((r) => ({ ...r, name: runnerName(r.runnerId) })),
    [runnersOnBase, runnerIdentity, nameById, extraNames],
  );

  if (loading || !gameState) {
    return <LoadingSpinner fullScreen />;
  }

  // Read-only Final view — event-sourced (gameState.isFinal from GAME_END)
  // with the pulled games row as a fallback for games completed elsewhere.
  if (gameState.isFinal || game?.status === 'completed') {
    const inningCount = lineScore
      ? Math.max(lineScore.awayRunsByInning.length, lineScore.homeRunsByInning.length)
      : 0;
    const lineRow = (
      label: string,
      runsByInning: number[],
      runs: number,
      hits: number,
      errors: number,
      isLast: boolean,
    ) => (
      <View className={`flex-row ${isLast ? '' : 'border-b border-gray-100'}`}>
        <Text className="w-24 px-2 py-1.5 text-score-xs font-semibold text-gray-700" numberOfLines={1}>
          {label}
        </Text>
        {Array.from({ length: inningCount }, (_, i) => (
          <Text key={i} className="w-8 py-1.5 text-center text-score-xs text-gray-600">
            {runsByInning[i] ?? '-'}
          </Text>
        ))}
        <Text className="w-8 py-1.5 text-center text-score-xs font-bold text-gray-900">{runs}</Text>
        <Text className="w-8 py-1.5 text-center text-score-xs text-gray-600">{hits}</Text>
        <Text className="w-8 py-1.5 text-center text-score-xs text-gray-600">{errors}</Text>
      </View>
    );

    return (
      <View className="flex-1 bg-white">
        <Stack.Screen options={{ title: `vs ${opponentName}`, headerShown: true }} />
        <ScoreBoard
          gameState={gameState}
          opponentName={awayLabel}
          teamName={homeLabel}
        />
        <View className="items-center pt-6 pb-2">
          <View className="px-3 py-1 rounded-full bg-gray-900">
            <Text className="text-white text-score-xs font-bold uppercase tracking-wide">Final</Text>
          </View>
        </View>
        {/*
          NOTE (Minor, task-8-review.md #2): `game?.status` briefly reads
          'completed' here even when finalize is failing or unconfigured,
          for roughly one sync interval right after End Game — handleEndGame
          writes the local `games` row's status optimistically, before any
          sync/finalize attempt runs. It self-corrects on the next pull that
          finds the row no longer locally-dirty. Not fixed here: doing so
          would mean holding back the optimistic write (complicating the
          fully-offline End Game flow) for a window that is bounded and
          self-healing, and that never produces a false *positive* — only a
          brief false silence in the failure case.
        */}
        {(clockHold || importHold) && (
          <View className="items-center mt-2">
            <HeldPlaysNotice hold={clockHold} />
            <HeldPlaysNotice hold={importHold} />
          </View>
        )}
        {gameState.isFinal && game?.status !== 'completed' && (
          <View className="mx-4 mt-2 p-3 bg-amber-50 border border-amber-300 rounded-lg">
            <Text className="text-score-sm font-semibold text-amber-900">{finalizeStatus.bannerTitle}</Text>
            <Text className="text-score-xs text-amber-800 mt-0.5">{finalizeStatus.bannerDetail}</Text>
          </View>
        )}
        {lineScore && (
          <View className="mx-4 mt-3 border border-gray-200 rounded-xl overflow-hidden">
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              <View>
                <View className="flex-row bg-gray-50 border-b border-gray-200">
                  <Text className="w-24 px-2 py-1.5 text-score-xs font-semibold text-gray-400" />
                  {Array.from({ length: inningCount }, (_, i) => (
                    <Text key={i} className="w-8 py-1.5 text-center text-score-xs font-semibold text-gray-500">
                      {i + 1}
                    </Text>
                  ))}
                  <Text className="w-8 py-1.5 text-center text-score-xs font-semibold text-gray-500">R</Text>
                  <Text className="w-8 py-1.5 text-center text-score-xs font-semibold text-gray-500">H</Text>
                  <Text className="w-8 py-1.5 text-center text-score-xs font-semibold text-gray-500">E</Text>
                </View>
                {lineRow(awayLabel, lineScore.awayRunsByInning, lineScore.awayRuns, lineScore.awayHits, lineScore.awayErrors, false)}
                {lineRow(homeLabel, lineScore.homeRunsByInning, lineScore.homeRuns, lineScore.homeHits, lineScore.homeErrors, true)}
              </View>
            </ScrollView>
          </View>
        )}
        <Text className="text-gray-400 text-score-xs text-center mt-4 px-6">
          Full box score and player stats are on the web dashboard.
        </Text>
      </View>
    );
  }

  return (
    <View className="flex-1 bg-white">
      <Stack.Screen options={{ title: `vs ${opponentName}`, headerShown: true }} />

      {/* Top: scoreboard — spans the full width above both panes so the score
          line reads across the whole screen instead of being boxed into the
          left column. */}
      <ScoreBoard
        gameState={gameState}
        opponentName={awayLabel}
        teamName={homeLabel}
      />

      <PaneRow isWide={isWide}>
      <BookPane
        isWide={isWide}
        moreLabel={!gameStarted ? 'More' : game?.opponentTeamId ? 'Their pitcher & batting order' : 'Batting order'}
      >

      {/* Book toolbar. These were floating over the pane on absolute
          positioning, which put them on top of the count once this column
          started with it — they are ordinary controls, so they sit in the
          flow like ordinary controls. */}
      <View className="flex-row items-center gap-2 px-4 pt-2">
        <TouchableOpacity
          onPress={() =>
            router.push({ pathname: '/(tabs)/schedule/games/[gameId]/lineup', params: { gameId } })
          }
          className="px-3 py-1.5 rounded-full bg-gray-100 border border-gray-200"
        >
          <Text className="text-score-xs font-semibold text-gray-700">Full lineup</Text>
        </TouchableOpacity>
        {gameStarted && (
          <TouchableOpacity
            onPress={() => setShowPlayFeed(true)}
            className="px-3 py-1.5 rounded-full bg-gray-100 border border-gray-200"
          >
            <Text className="text-score-xs font-semibold text-gray-700">Play-by-Play</Text>
          </TouchableOpacity>
        )}
        {leagueSettings.guests.allowed && (
          <TouchableOpacity
            onPress={() => setShowGuestModal(true)}
            className="px-3 py-1.5 rounded-full bg-emerald-100 border border-emerald-200"
          >
            <Text className="text-score-xs font-semibold text-emerald-800">+ Guest</Text>
          </TouchableOpacity>
        )}
      </View>

      {/* League-rule advisories (mercy / run cap / regulation complete) */}
      {gameEndDecision && !gameState.isFinal && (
        <View className="mx-4 mt-2 p-3 bg-amber-50 border border-amber-300 rounded-lg flex-row items-center">
          <View className="flex-1">
            <Text className="text-score-sm font-semibold text-amber-900">End game?</Text>
            <Text className="text-score-xs text-amber-800 mt-0.5">{gameEndDecision.message}</Text>
          </View>
          <TouchableOpacity
            onPress={confirmEndGame}
            className="ml-2 px-3 py-1.5 rounded-full bg-amber-600"
          >
            <Text className="text-score-xs font-semibold text-white">End Game</Text>
          </TouchableOpacity>
        </View>
      )}
      {runCapReached && (
        <View className="mx-4 mt-2 p-3 bg-blue-50 border border-blue-300 rounded-lg flex-row items-center">
          <View className="flex-1">
            <Text className="text-score-sm font-semibold text-blue-900">Run cap reached</Text>
            <Text className="text-score-xs text-blue-800 mt-0.5">
              This half-inning ends at the league run cap.
            </Text>
          </View>
          <TouchableOpacity
            onPress={confirmInningChange}
            className="ml-2 px-3 py-1.5 rounded-full bg-blue-600"
          >
            <Text className="text-score-xs font-semibold text-white">Switch sides</Text>
          </TouchableOpacity>
        </View>
      )}
      {ghostRunnerBase && (
        <View className="mx-4 mt-2 p-3 bg-purple-50 border border-purple-300 rounded-lg">
          <Text className="text-score-sm font-semibold text-purple-900">Ghost runner</Text>
          <Text className="text-score-xs text-purple-800 mt-0.5">
            Place a runner on {ghostRunnerBase === 1 ? '1st' : ghostRunnerBase === 2 ? '2nd' : '3rd'} via Substitution → Pinch Runner.
          </Text>
        </View>
      )}

      {/* Middle: count + baserunners */}
      <CountDisplay gameState={gameState} />
      {/* Pitch counts live in the input pane — the scorer watches them while
          calling pitches, not while reading the count. */}
      <View className="flex-row items-center justify-between px-5 py-3 border-b border-gray-100">
        <BaserunnerDisplay
          gameState={gameState}
          onRecordStolenBase={handleStolenBase}
          onRecordCaughtStealing={handleCaughtStealing}
          onRecordAdvance={handleRunnerAdvance}
          onRecordPickoffOut={handlePickoffOut}
          onRecordPinchRunner={handlePinchRunner}
          onRecordCourtesyRunner={
            leagueSettings.substitutions.courtesyRunnerForCatcherPitcher
              ? handleCourtesyRunner
              : undefined
          }
          roster={roster}
          runnerShortLabel={runnerShortLabel}
          runnerName={runnerName}
        />
        {/* Offline is a normal state for field scoring, so it reads as
            information, not a fault. A red warning is reserved for a sync
            that actually failed while connected — otherwise the scorer
            learns to ignore the one signal that should mean something. */}
        {isSyncing ? (
          <Text className="text-score-xs text-blue-500">Syncing…</Text>
        ) : isOffline ? (
          <Text className="text-score-xs text-slate-500">
            Offline{pendingEventsCount > 0 ? ` · ${pendingEventsCount} saved` : ' · saved on device'}
          </Text>
        ) : clockHold || importHold ? (
          <HeldPlaysNotice hold={clockHold ?? importHold} />
        ) : lastSyncError ? (
          <Text className="text-score-xs text-red-600">⚠ Sync failed</Text>
        ) : pendingEventsCount > 0 ? (
          <Text className="text-score-xs text-amber-600">{pendingEventsCount} unsynced</Text>
        ) : null}
      </View>

      {/* Pre-game lineup prompt. Keyed off whether GAME_START exists — the
          one fact that means "not started". It was once keyed off
          gameState.currentPitcherId, which INNING_CHANGE resets, so it
          reappeared every half-inning; then off ourPitcherId, which is null
          on a started game whenever our pitcher isn't in the slot isHome
          reads. Either way it offered the start wizard mid-game, and
          running it wrote a second GAME_START. */}
      {!gameStarted && (
        <TouchableOpacity
          className="mx-4 mt-2 p-3 bg-amber-50 border border-amber-300 rounded-lg flex-row items-center"
          onPress={() => openLineupModal(savedLineup !== null)}
        >
          <Text className="flex-1 text-score-sm text-amber-900">
            {savedLineup ? (
              <>
                <Text className="font-semibold">Lineup set</Text>
                <Text> — tap to choose what to track and start the game.</Text>
              </>
            ) : (
              <>
                <Text className="font-semibold">Set starting lineup</Text>
                <Text> — tap to pick your starting pitcher and batting order.</Text>
              </>
            )}
          </Text>
          <Text className="text-amber-900 font-semibold">{savedLineup ? 'Start' : 'Set'}</Text>
        </TouchableOpacity>
      )}

      <LineupSetupModal
        visible={showLineupModal}
        roster={roster}
        maxBatters={wizardMaxBatters}
        // Prefill from the saved lineup: the player whose starting position
        // is pitcher takes the mound; the saved order (slot 1 first) seeds
        // the batting-order step.
        initialBattingOrder={initialBattingOrder}
        initialPitcherId={initialPitcherId}
        opponentName={opponentName}
        opponentRoster={startWizardOpponentRoster}
        initialOpponentPitcherId={initialOpponentPitcherId}
        allowUnknownOpponentPitcher={!!game?.leagueGameId}
        startAtTracking={lineupModalFromSaved}
        planTracking={planTracking}
        onCancel={() => setShowLineupModal(false)}
        onSubmit={handleStartGame}
      />

      <GuestPlayerModal
        visible={showGuestModal}
        gameId={gameId}
        teamId={teamId}
        leagueId={leagueId}
        defaultCountTowardStats={leagueSettings.guests.countTowardStatsDefault}
        maxBatters={maxBatters}
        onClose={() => setShowGuestModal(false)}
      />

      <PlayFeedSheet
        visible={showPlayFeed}
        onClose={() => setShowPlayFeed(false)}
        rows={playFeedRows}
        onVoid={voidEvent}
      />


      {/* Their pitcher — the other team's book, so a league game credits
          their pitchers. Shown whenever we can name the opponent. */}
      {gameStarted && game?.opponentTeamId && (
        <View className="flex-row items-center px-4 py-2 border-t border-gray-100">
          <Text className="flex-1 text-score-sm text-gray-500" numberOfLines={1}>
            {opponentName} pitcher:{' '}
            <Text className="font-semibold text-gray-800">
              {opponentPitcherId ? opponentNameById.get(opponentPitcherId) ?? 'Unknown player' : 'not set'}
            </Text>
          </Text>
          <TouchableOpacity
            onPress={() => setShowChangeOpponentPitcher(true)}
            className="px-3 py-1 rounded-full bg-slate-200"
          >
            <Text className="text-score-xs font-semibold text-slate-700">Change their pitcher</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Next up — on deck while we bat, leading off our next half while the
          opponent does. Named for what it is in each case so the scorer
          doesn't have to work out which. */}
      {gameStarted && battingOrderView.length > 0 && (
        <BattingOrderCard
          title={battingOrderTitle}
          rows={battingOrderView}
          currentBatterId={currentPlateBatterId}
          onDeckBatterId={onDeckBatterId}
          accent={weBat ? 'ours' : 'theirs'}
          headerRight={
            <View className="flex-row items-center gap-2">
              {(weBat ? battingSlots.length > 0 : opponentSlots.length > 0) && (
                <TouchableOpacity
                  onPress={() =>
                    weBat ? setShowBatterPicker(true) : setShowOpponentBatterPicker(true)
                  }
                  className={`px-3 py-1 rounded-full ${weBat ? 'bg-emerald-600' : 'bg-slate-600'}`}
                >
                  <Text className="text-score-xs font-semibold text-white">Change</Text>
                </TouchableOpacity>
              )}
              {!skipError && (
                <TouchableOpacity
                  onPress={() => {
                    handleSkipBatter().catch((err: unknown) => {
                      console.warn(`[score] skip batter failed game=${gameId}:`, err);
                      Alert.alert('Batter not skipped', 'The skip could not be saved. Please try again.');
                    });
                  }}
                  accessibilityLabel="Skip the batter at the plate"
                  className={`px-3 py-1 rounded-full ${weBat ? 'bg-emerald-100' : 'bg-slate-200'}`}
                >
                  <Text
                    className={`text-score-xs font-semibold ${weBat ? 'text-emerald-800' : 'text-slate-700'}`}
                  >
                    Skip
                  </Text>
                </TouchableOpacity>
              )}
              <TouchableOpacity
                onPress={() =>
                  weBat ? setShowAddOurBatter(true) : setShowAddOpponentBatter(true)
                }
                className={`px-3 py-1 rounded-full ${weBat ? 'bg-emerald-100' : 'bg-slate-200'}`}
              >
                <Text
                  className={`text-score-xs font-semibold ${weBat ? 'text-emerald-800' : 'text-slate-700'}`}
                >
                  + Batter
                </Text>
              </TouchableOpacity>
              {gameScoringSettings.status === 'ready' &&
                leagueSettings.lineup.allowMidGameContraction && (
                  <TouchableOpacity
                    onPress={() => {
                      setContractionSide(weBat ? 'us' : 'opponent');
                      setShowRemoveBatter(true);
                    }}
                    className={`px-3 py-1 rounded-full ${weBat ? 'bg-emerald-100' : 'bg-slate-200'}`}
                  >
                    <Text
                      className={`text-score-xs font-semibold ${weBat ? 'text-emerald-800' : 'text-slate-700'}`}
                    >
                      Drop
                    </Text>
                  </TouchableOpacity>
                )}
            </View>
          }
        />
      )}
      <RemoveBatterModal
        visible={showRemoveBatter}
        side={contractionSide}
        onSideChange={setContractionSide}
        betweenPlateAppearances={betweenPlateAppearances}
        rows={showRemoveBatter ? contractionOrder.slots.map((slot) => ({
          slot,
          name: contractionSide === 'us'
            ? batterName(slot.playerId)
            : (opponentNameById.get(slot.playerId) ?? 'Opponent batter'),
          reason: !lineupLoaded
            ? 'Wait for the lineup to load.'
            : contractionOrder.slots.length <= 1
              ? 'At least one batter must remain.'
              : validateLineupContraction({
                  slot,
                  settings: leagueSettings,
                  runnersOnBase: gameState
                    ? Object.values(gameState.runnersOnBase).filter(
                        (id): id is string => id !== null,
                      )
                    : [],
                  betweenPlateAppearances,
                }),
        })) : []}
        saving={removingBatter}
        onRemove={(slot) => {
          // A second tap before the rows re-render as disabled must not clear
          // the first removal's saving state when its no-op call returns.
          if (lineupChangeLockRef.current) return;
          setRemovingBatter(true);
          handleContractBatter(slot, contractionSide === 'opponent')
            .catch((err: unknown) => {
              console.warn(
                `[score] remove batter failed game=${gameId} player=${slot.playerId} slot=${slot.battingOrder}:`,
                err,
              );
              Alert.alert('Batter not dropped', 'The lineup change could not be saved. Please try again.');
            })
            .finally(() => setRemovingBatter(false));
        }}
        onCancel={() => setShowRemoveBatter(false)}
      />
      {/* An empty order still needs its Add control — the batter buttons live
          in the card header, and the opponent's book starts empty, so without
          this there is no way to enter the first one. */}
      {gameStarted && battingOrderView.length === 0 && (
        <View className="flex-row items-center px-4 py-2 border-t border-gray-100">
          <Text className="flex-1 text-score-sm text-gray-500" numberOfLines={1}>
            No {weBat ? 'batting order' : `${opponentName} order`} set
          </Text>
          <TouchableOpacity
            onPress={() =>
              weBat ? setShowAddOurBatter(true) : setShowAddOpponentBatter(true)
            }
            className={`px-3 py-1 rounded-full ${weBat ? 'bg-emerald-100' : 'bg-slate-200'}`}
          >
            <Text
              className={`text-score-xs font-semibold ${weBat ? 'text-emerald-800' : 'text-slate-700'}`}
            >
              + Batter
            </Text>
          </TouchableOpacity>
        </View>
      )}
      {gameStarted && battingOrderView.length === 0 && nextBatter
        && nextBatter.playerId !== currentPlateBatterId && (
        <View className="flex-row items-center px-4 py-2 border-t border-gray-100">
          <Text className="text-score-xs text-gray-500 w-20">Up next</Text>
          <Text className="flex-1 text-score-sm text-gray-900" numberOfLines={1}>
            <Text className="font-semibold">{nextBatterName(nextBatter.playerId)}</Text>
            <Text className="text-score-xs text-gray-500">{'  '}slot {nextBatter.battingOrder}</Text>
          </Text>
        </View>
      )}

      {/* Play-by-play — below the batting order, scrolling independently
          of the rest of the read pane. */}
      <BatterPickerModal
        visible={showBatterPicker}
        slots={battingSlots}
        batterName={batterName}
        dueBatterId={dueBatter?.playerId ?? null}
        selectedId={ourBatterId}
        onSelect={(playerId) => {
          setBatterOverrideId(playerId);
          setShowBatterPicker(false);
        }}
        onCancel={() => setShowBatterPicker(false)}
      />

      <OpponentBatterPickerModal
        visible={showOpponentBatterPicker}
        slots={opponentBattingSlots.map((slot) => ({ ...slot, name: opponentNameById.get(slot.playerId) ?? 'Unknown batter' }))}
        dueBatterId={opponentDueBatter?.playerId ?? null}
        selectedId={opponentBatterId}
        onSelect={(playerId) => {
          setOpponentBatterOverrideId(playerId);
          setShowOpponentBatterPicker(false);
        }}
        onCancel={() => setShowOpponentBatterPicker(false)}
      />

      <AddBatterModal
        visible={showAddOpponentBatter}
        title={opponentNeedsBatter ? `Who's up for ${opponentName}?` : `Add ${opponentName} batter`}
        teamName={opponentName}
        topOfOrder={
          opponentNeedsBatter && opponentResolution.kind === 'ask' && opponentResolution.topOfOrder
            ? {
                name: opponentNameById.get(opponentResolution.topOfOrder.playerId) ?? 'Unknown batter',
                onPick: () => {
                  if (opponentResolution.kind !== 'ask' || !opponentResolution.topOfOrder) return;
                  setOpponentBatterOverrideId(opponentResolution.topOfOrder.playerId);
                  setShowAddOpponentBatter(false);
                },
              }
            : null
        }
        rosterLabel="ON THEIR ROSTER"
        roster={opponentRosterNotBatting.map((p) => ({ id: p.remoteId, name: opponentDisplayName(p) }))}
        allowUnknownPlayer={!!game?.leagueGameId}
        onSubmit={handleAddOpponentBatter}
        onCancel={() => setShowAddOpponentBatter(false)}
      />

      <AddBatterModal
        visible={showChangeOpponentPitcher}
        title={`${opponentName} pitching change`}
        teamName={opponentName}
        rosterLabel="ON THEIR ROSTER"
        roster={opponentRoster
          .filter((p) => p.remoteId !== opponentPitcherId)
          .map((p) => ({ id: p.remoteId, name: opponentDisplayName(p) }))}
        allowUnknownPlayer={!!game?.leagueGameId}
        noun="pitcher"
        onSubmit={handleChangeOpponentPitcher}
        onCancel={() => setShowChangeOpponentPitcher(false)}
      />

      <CaughtStealingModal
        runner={caughtStealingFor}
        onRecord={(sequence) => {
          if (caughtStealingFor) {
            recordCaughtStealing(
              caughtStealingFor.base,
              caughtStealingFor.runnerId,
              sequence,
            ).catch(console.warn);
          }
        }}
        onCancel={() => setCaughtStealingFor(null)}
      />

      <AddBatterModal
        visible={showAddOurBatter}
        title={ourNeedsBatter ? `Who's up for ${teamName}?` : `Add ${teamName} batter`}
        teamName={teamName}
        topOfOrder={
          ourNeedsBatter && ourResolution.kind === 'ask' && ourResolution.topOfOrder
            ? {
                name: batterName(ourResolution.topOfOrder.playerId),
                onPick: () => {
                  if (ourResolution.kind !== 'ask' || !ourResolution.topOfOrder) return;
                  setBatterOverrideId(ourResolution.topOfOrder.playerId);
                  setShowAddOurBatter(false);
                },
              }
            : null
        }
        rosterLabel="ON YOUR ROSTER"
        roster={addBatterCandidates(roster, {
          battingOrderIds: battingSlots.map((slot) => slot.playerId),
          droppedIds: activeTeamOrder.droppedPlayerIds,
          historyIds: lineupExtensionHistory.playerIds,
        })
          .map((p) => ({
            id: p.id,
            name: p.jerseyNumber != null ? `#${p.jerseyNumber} ${p.name}` : p.name,
          }))}
        onSubmit={handleAddOurBatter}
        onCancel={() => setShowAddOurBatter(false)}
      />

      </BookPane>
      <ActionPane isWide={isWide}>

      {gameStarted && (
        <RunnersPanel
          runners={namedRunners}
          onSteal={handleStolenBase}
          onCaught={handleCaughtStealing}
          onAdvance={handleRunnerAdvance}
          onPickoff={handlePickoff}
        />
      )}

      {gameStarted && (
        <PitchCountStrip
          pitcherLabel={
            theirPitcherInStrip
              ? theirPitcherInStrip.label
              : displayPitcherId
                ? ourPlayerIds.has(displayPitcherId)
                  ? batterName(displayPitcherId)
                  : 'Opponent pitcher'
                : 'No pitcher set'
          }
          pitcherNeeded={theirPitcherInStrip?.needsPitcher ?? false}
          onPressPitcher={theirPitcherInStrip ? () => setShowChangeOpponentPitcher(true) : undefined}
          pitcherAccessibilityLabel={
            theirPitcherInStrip
              ? theirPitcherInStrip.needsPitcher
                ? `${opponentName} pitcher not set. Set their pitcher.`
                : `${opponentName} pitcher ${opponentNameById.get(opponentPitcherId ?? '') ?? ''}. Change their pitcher.`
              : undefined
          }
          pitches={currentPitchTotal}
          strikes={currentStrikeTotal}
          staffPitches={staffTotals.pitches}
          staffStrikes={staffTotals.strikes}
          status={pitchStatus}
        />
      )}

      {/* Bottom: lineup gate, 3-outs prompt, or pitch / outcome input.
          deriveGameState holds the half open until an explicit
          INNING_CHANGE, so at 3 outs the input surface is replaced by the
          switch-sides prompt.

          The lineup gate comes first and is a hard block, not a nag. Pitcher
          attribution is derived from GAME_START / PITCHING_CHANGE, so a pitch
          recorded before GAME_START belongs to no pitcher at all — it lands in
          game_events, counts toward nothing, and silently corrupts the pitch
          count that compliance depends on. GAME_START is written only by
          handleStartGame, which the wizard reaches only with a starting
          pitcher and a non-empty batting order, so gating on it enforces both
          without duplicating the wizard's rules here. */}
      {!gameStarted ? (
        savedLineup ? (
          <View className="items-center justify-center px-6" style={ACTION_SURFACE_FILL}>
            <Text className="text-score-2xl font-bold text-gray-900 mb-1">Lineup set</Text>
            <Text className="text-score-sm text-gray-500 text-center mb-5">
              {savedLineup.slottedOrder.length} {savedLineup.slottedOrder.length === 1 ? 'batter' : 'batters'} ·
              Pitcher: {batterName(savedLineup.pitcherId)}. Choose what to track, then start the game.
            </Text>
            <TouchableOpacity
              onPress={() => openLineupModal(true)}
              className="w-full bg-blue-600 rounded-2xl py-4 items-center"
            >
              <Text className="text-white text-score-lg font-bold">Start game</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => openLineupModal(false)} className="mt-3 py-2">
              <Text className="text-blue-700 text-score-sm font-semibold">Change lineup</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <View className="items-center justify-center px-6" style={ACTION_SURFACE_FILL}>
            <Text className="text-score-2xl font-bold text-gray-900 mb-1">Lineup required</Text>
            <Text className="text-score-sm text-gray-500 text-center mb-5">
              Set your batting order and starting pitcher before scoring. Pitches
              recorded without a lineup can&apos;t be credited to a pitcher.
            </Text>
            <TouchableOpacity
              onPress={() => openLineupModal(false)}
              className="w-full bg-blue-600 rounded-2xl py-4 items-center"
            >
              <Text className="text-white text-score-lg font-bold">Set starting lineup</Text>
            </TouchableOpacity>
          </View>
        )
      ) : gameState.outs >= OUTS_PER_INNING ? (
        <View className="items-center justify-center px-6" style={ACTION_SURFACE_FILL}>
          <Text className="text-score-2xl font-bold text-gray-900 mb-1">3 outs</Text>
          <Text className="text-score-sm text-gray-500 mb-5">
            {gameState.isTopOfInning ? 'Top' : 'Bottom'} {gameState.inning} is over.
          </Text>
          {/* When the league rules say the game can end here (regulation
              complete, mercy), ending the game leads; otherwise the next
              half leads and End Game stays available as the secondary. */}
          {gameEndDecision ? (
            <>
              <TouchableOpacity
                onPress={confirmEndGame}
                className="w-full bg-amber-600 rounded-2xl py-4 items-center"
              >
                <Text className="text-white text-score-lg font-bold">End Game — {lineScore ? `${lineScore.homeRuns}–${lineScore.awayRuns}` : 'Final'}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => { handleInningChange().catch(console.warn); }}
                className="w-full bg-blue-600 rounded-2xl py-3 items-center mt-3"
              >
                <Text className="text-white text-score-base font-bold">Start {nextHalfLabel} ▸</Text>
              </TouchableOpacity>
            </>
          ) : (
            <>
              <TouchableOpacity
                onPress={() => { handleInningChange().catch(console.warn); }}
                className="w-full bg-blue-600 rounded-2xl py-4 items-center"
              >
                <Text className="text-white text-score-lg font-bold">Start {nextHalfLabel} ▸</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={confirmEndGame} className="mt-3 px-4 py-2">
                <Text className="text-gray-600 text-score-sm font-semibold">End Game</Text>
              </TouchableOpacity>
            </>
          )}
          <TouchableOpacity onPress={() => { handleUndo().catch(console.warn); }} className="mt-2 px-4 py-2">
            <Text className="text-gray-500 text-score-sm">Undo last event</Text>
          </TouchableOpacity>
        </View>
      ) : sideDueVacancyIndex !== null ? (
        <View className="items-center justify-center px-6" style={ACTION_SURFACE_FILL}>
          <Text className="text-score-2xl font-bold text-gray-900 mb-1">Empty lineup spot</Text>
          <Text className="text-score-sm text-gray-500 mb-5 text-center">
            {weBat ? teamName : opponentName}
            {sideDueVacancySpot !== null ? ` spot #${sideDueVacancySpot}` : ''} is empty after a dropped batter.
            Take an automatic out? It is an out for the defense, with the putout to the catcher.
          </Text>
          <TouchableOpacity
            onPress={() => { handleEmptySpot(true).catch((err: unknown) => {
              console.warn(`[score] automatic out failed game=${gameId}:`, err);
              Alert.alert('Not saved', 'The automatic out could not be saved. Please try again.');
            }); }}
            className="w-full bg-red-600 rounded-2xl py-4 items-center"
          >
            <Text className="text-white text-score-lg font-bold">Yes, automatic out</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => { handleEmptySpot(false).catch((err: unknown) => {
              console.warn(`[score] pass empty spot failed game=${gameId}:`, err);
              Alert.alert('Not saved', 'Skipping the empty spot could not be saved. Please try again.');
            }); }}
            className="w-full bg-gray-100 rounded-2xl py-4 items-center mt-3"
          >
            <Text className="text-gray-800 text-score-lg font-bold">No, skip the spot</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => { handleUndo().catch(console.warn); }} className="mt-2 px-4 py-2">
            <Text className="text-gray-500 text-score-sm">Undo last event</Text>
          </TouchableOpacity>
        </View>
      ) : sideNeedsBatter ? (
        <View className="items-center justify-center px-6" style={ACTION_SURFACE_FILL}>
          <Text className="text-score-2xl font-bold text-gray-900 mb-1">Who&apos;s up?</Text>
          <Text className="text-score-sm text-gray-500 mb-5 text-center">
            {weBat ? teamName : opponentName} — pick the batter coming up, or add a new one.
          </Text>
          <TouchableOpacity
            onPress={() => (weBat ? setShowAddOurBatter(true) : setShowAddOpponentBatter(true))}
            className="w-full bg-slate-800 rounded-2xl py-4 items-center"
          >
            <Text className="text-white text-score-lg font-bold">Choose batter</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => { handleUndo().catch(console.warn); }} className="mt-2 px-4 py-2">
            <Text className="text-gray-500 text-score-sm">Undo last event</Text>
          </TouchableOpacity>
        </View>
      ) : (
      <PitchInput
        onRecordPitch={handlePitch}
        trackPitchType={scoringConfig.pitchType}
        trackHitLocation={scoringConfig.hitLocation}
        onBattedBall={battedBallSlot.set}
        trackPitchLocation={scoringConfig.pitchLocation}
        {...wrappedInPlayHandlers}
        onRecordStrikeout={handleStrikeout}
        onRecordCatcherInterference={handleCatcherInterference}
        sacFlyEligible={sacEligibility.sacFly}
        sacBuntEligible={sacEligibility.sacBunt}
        doublePlayEligible={multipleOut.doublePlay}
        triplePlayEligible={multipleOut.triplePlay}
        outs={gameState?.outs}
        sacEligibilityForTrajectory={(trajectory) =>
          gameState
            ? sacrificeEligibility(
                { outs: gameState.outs, runnersOnBase: gameState.runnersOnBase },
                trajectory,
              )
            : { sacFly: false, sacBunt: false }
        }
        onRecordRunnerOut={handleRunnerOut}
        onRecordWildPitch={handleWildPitch}
        onRecordPassedBall={handlePassedBall}
        onRecordBalk={handleBalk}
        onRecordPitchingChange={handlePitchingChange}
        onRecordPinchHitter={handlePinchHitter}
        onRecordDefensiveSub={handleDefensiveSub}
        onRecordPositionChange={handlePositionChange}
        onRecordAddBatter={canExtendLineup ? handleAddBatter : undefined}
        activeBattingOrderPlayerIds={battingSlots.map((slot) => slot.playerId)}
        droppedBatterIds={activeTeamOrder.droppedPlayerIds}
        lineupExtensionHistoryIds={[...lineupExtensionHistory.playerIds]}
        defensiveLineup={defensiveLineup}
        roster={roster}
        pitcherBadges={pitcherBadges}
        onUndoLastEvent={handleUndo}
        runnersOnBase={runnersOnBase}
        onRecordDroppedThirdStrike={handleDroppedThirdStrike}
        d3kModalOpen={showD3KModal}
        setD3KModalOpen={setShowD3KModal}
      />
      )}

      {/* Secondary actions sit under the input surface: reached a few times
          a game, so they belong with the other taps but below the ones made
          every pitch. */}
      {gameStarted && !gameState.isFinal && gameState.outs < OUTS_PER_INNING && (
        <View className="flex-row items-center gap-2 px-4 py-2 border-t border-gray-100">
          <TouchableOpacity
            onPress={confirmInningChange}
            className="px-3 py-1.5 rounded-full bg-gray-100 border border-gray-200"
          >
            <Text className="text-score-xs font-semibold text-gray-700">End Inning ▸</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={confirmEndGame}
            className={`px-3 py-1.5 rounded-full border ${
              gameEndDecision ? 'bg-amber-100 border-amber-300' : 'bg-gray-100 border-gray-200'
            }`}
          >
            <Text className={`text-score-xs font-semibold ${gameEndDecision ? 'text-amber-800' : 'text-gray-700'}`}>
              End Game
            </Text>
          </TouchableOpacity>
        </View>
      )}
      </ActionPane>
      </PaneRow>
      {scoringRulesBlocked && (
        <View className="absolute inset-0 z-50 items-center justify-center bg-white/95 px-8">
          <Text className="text-center text-score-lg font-bold text-gray-900">
            {rejectedChange ? 'Tournament change rejected' : !tournamentRejectionsLoaded
              ? 'Restoring saved sync status…' : gameScoringSettings.status === 'loading'
              ? 'Verifying game rules…'
              : tournamentLineupMissing
                ? 'Tournament lineup unavailable'
                : 'Game rules unavailable'}
          </Text>
          <Text className="mt-2 text-center text-score-sm text-gray-600">
            {rejectedChange
              ? `Event ${rejectedChange.sequenceNumber}: ${rejectedChange.reason}. Your events remain saved on this device. Resolve coaching access or cancel the rejected lineup change, then retry. Review any subsequent plays after cancelling a change.`
              : !tournamentRejectionsLoaded
              ? (lastSyncError?.message ?? 'Checking saved lineup rejections before scoring.')
              : tournamentLineupMissing
              ? (gameScoringSettings.error ?? 'Download this game’s lineup before scoring offline.')
              : gameScoringSettings.status === 'loading'
                ? 'Scoring controls will unlock after this game’s rules load.'
                : (gameScoringSettings.error ?? 'Reconnect and sync this game before scoring.')}
          </Text>
          {rejectedChange?.eventType === EventType.SUBSTITUTION && (
            <TouchableOpacity disabled={isSyncing} onPress={() => {
              Alert.alert('Cancel rejected lineup change?', 'The attempt and its cancellation will remain in the game history. Review later plays before continuing.', [
                { text: 'Keep change', style: 'cancel' },
                { text: 'Cancel change', onPress: () => void cancelRejectedLineupChange() },
              ]);
            }} className="mt-4 rounded-lg border border-red-300 px-5 py-3">
              <Text className="font-semibold text-red-700">Cancel rejected change</Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity
            onPress={() => {
              if (rejectedChange || !tournamentRejectionsLoaded) triggerSync().catch(console.warn);
              if (gameScoringSettings.status === 'error') gameScoringSettings.retry();
              if (tournamentLineupMissing) triggerSync().catch(console.warn);
            }}
            className="mt-4 rounded-lg bg-blue-700 px-5 py-3"
          >
            <Text className="font-semibold text-white">Retry</Text>
          </TouchableOpacity>
        </View>
      )}
    </View>
  );
}

/**
 * Side-by-side on tablets, stacked on phones. Split out as components rather
 * than inline ternaries so the two panes stay readable — conditionally
 * wrapping a block in JSX needs matched tags on both sides.
 */
function PaneRow({ isWide, children }: { isWide: boolean; children: ReactNode }) {
  return (
    <View className="flex-1" style={isWide ? { flexDirection: 'row' } : undefined}>
      {children}
    </View>
  );
}

/**
 * The book — everything the scorer READS: the count, the bases, the order.
 *
 * The screen had drifted into three columns with the same fact in two of
 * them (who is at the plate was both a "Now batting" line and a highlighted
 * lineup row). One reading column and one tapping column is fewer places to
 * look, and it lets each fact live exactly once.
 *
 * The flex lives on a plain View and the ScrollView fills it. An uneven flex
 * set directly on a ScrollView is not honoured — it collapses towards its
 * content — which is why earlier splits only ever worked at 1:1.
 */
function BookPane({ isWide, moreLabel, children }: { isWide: boolean; moreLabel: string; children: ReactNode }) {
  if (!isWide) {
    // Phones stack the book above the action pane. Unscrolled, a full batting
    // order pushed the pad off the bottom and squeezed its rows on top of each
    // other. The book takes what the pad leaves (basis 0) and scrolls; the
    // floor keeps the count and bases, which sit at its top, in view.
    return <PhoneBookPane moreLabel={moreLabel}>{children}</PhoneBookPane>;
  }
  return (
    <View className="border-r border-gray-200 bg-white" style={{ flex: 5 }}>
      <ScrollView indicatorStyle="black" style={{ flex: 1 }}>{children}</ScrollView>
    </View>
  );
}

/**
 * The action surface — everything the scorer TAPS. Never scrolls, so the
 * buttons are always where they were last time. Given the larger share:
 * it is touched dozens of times an inning, the book is read.
 */
function ActionPane({ isWide, children }: { isWide: boolean; children: ReactNode }) {
  if (!isWide) {
    // Sized to its content on phones, so every button keeps its full height.
    // It may still shrink when the screen truly runs out, which PitchInput
    // absorbs in its own scrollable modifiers section, never the outcome
    // buttons.
    return (
      <View testID="action-pane-phone" style={{ flexGrow: 0, flexShrink: 1, flexBasis: 'auto' }}>
        {children}
      </View>
    );
  }
  return <View style={{ flex: 7 }}>{children}</View>;
}

/**
 * Batting-order picker for the per-PA override — lists the effective order
 * (subs folded in), highlights who is due up, and lets the scorer point the
 * rotation at a different batter when the lineup has drifted.
 */
function BatterPickerModal({
  visible,
  slots,
  batterName,
  dueBatterId,
  selectedId,
  onSelect,
  onCancel,
}: {
  visible: boolean;
  slots: BattingSlot[];
  batterName: (id: string) => string;
  dueBatterId: string | null;
  selectedId: string | null;
  onSelect: (playerId: string) => void;
  onCancel: () => void;
}) {
  const sorted = [...slots].sort((a, b) => a.battingOrder - b.battingOrder);
  return (
    <AppModal visible={visible} transparent animationType="slide" onRequestClose={onCancel}>
      <View className="flex-1 justify-end bg-black/50">
        <View className="bg-white rounded-t-2xl px-5 pb-8 pt-5" style={{ maxHeight: '75%' }}>
          <Text className="text-score-lg font-bold text-gray-900 mb-1">Now Batting</Text>
          <Text className="text-score-sm text-gray-500 mb-4">
            Pick who is at the plate. The rotation resumes from this batter
            after the plate appearance completes.
          </Text>
          <ScrollView indicatorStyle="black" className="max-h-96">
            <View className="gap-2">
              {sorted.map((slot) => {
                const isSelected = slot.playerId === selectedId;
                const isDue = slot.playerId === dueBatterId;
                return (
                  <TouchableOpacity
                    key={`${slot.battingOrder}-${slot.playerId}`}
                    className={`flex-row items-center rounded-xl px-4 py-3 border ${
                      isSelected ? 'bg-emerald-600 border-emerald-700' : 'bg-white border-gray-300'
                    }`}
                    onPress={() => onSelect(slot.playerId)}
                  >
                    <Text className={`w-8 font-bold ${isSelected ? 'text-white' : 'text-gray-400'}`}>
                      {slot.battingOrder}
                    </Text>
                    <Text className={`flex-1 font-semibold ${isSelected ? 'text-white' : 'text-gray-900'}`}>
                      {batterName(slot.playerId)}
                    </Text>
                    {isDue && (
                      <Text className={`text-score-xs font-semibold ${isSelected ? 'text-emerald-100' : 'text-emerald-700'}`}>
                        due up
                      </Text>
                    )}
                  </TouchableOpacity>
                );
              })}
            </View>
          </ScrollView>
          <TouchableOpacity
            className="mt-4 rounded-xl px-5 py-3 bg-gray-100 items-center"
            onPress={onCancel}
          >
            <Text className="text-gray-700 font-semibold">Cancel</Text>
          </TouchableOpacity>
        </View>
      </View>
    </AppModal>
  );
}

/** "Griffin Baldwin" -> "GB"; the fallback when we have no jersey number. */
function initialsOf(name: string): string {
  const parts = name.replace(/^#\S+\s*/, '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '\u2022';
  return parts.slice(0, 2).map((w) => w[0]!.toUpperCase()).join('');
}

/** One runner action — a quiet pill, since a row of these sits under a name. */
function RunnerAction({
  label,
  tone,
  onPress,
}: {
  label: string;
  tone: string;
  onPress: () => void;
}) {
  return (
    <TouchableOpacity className={`px-2.5 py-1.5 rounded-lg border ${tone}`} onPress={onPress}>
      <Text className="text-score-11px font-semibold">{label}</Text>
    </TouchableOpacity>
  );
}

const BASE_ABBREV: Record<1 | 2 | 3, string> = { 1: '1B', 2: '2B', 3: '3B' };

/**
 * Who is on base and what can happen to them, in one place.
 *
 * These plays were reachable only by tapping a base in the diamond or opening
 * the Runners sheet — two drills for the events that happen while the scorer
 * is already watching a pitch. With someone aboard the choices are few and
 * known, so they are laid out rather than hidden.
 *
 * The rarer per-runner plays (pinch runner, courtesy runner) stay behind the
 * base tap: they are substitutions, not pitches, and are not worth the room.
 */
function RunnersPanel({
  runners,
  onSteal,
  onCaught,
  onAdvance,
  onPickoff,
}: {
  runners: Array<{ base: 1 | 2 | 3; runnerId: string; name: string }>;
  onSteal: (base: 1 | 2 | 3, runnerId: string) => void;
  onCaught: (base: 1 | 2 | 3, runnerId: string) => void;
  onAdvance: (base: 1 | 2 | 3, runnerId: string, reason: AdvanceReason) => void;
  onPickoff: (base: 1 | 2 | 3, runnerId: string, outcome: PickoffOutcome) => void;
}) {
  const [pickoffFor, setPickoffFor] =
    useState<{ base: 1 | 2 | 3; runnerId: string; name: string } | null>(null);
  if (runners.length === 0) return null;
  return (
    <View className="px-4 py-2 border-b border-gray-200 bg-white">
      <Text className="text-score-11px font-semibold text-gray-500 mb-1.5">ON BASE</Text>
      <View className="gap-1.5">
        {runners.map((r) => (
          <View key={`${r.base}-${r.runnerId}`} className="flex-row items-center gap-1.5">
            <View className="w-8 py-1 rounded-md bg-amber-100 items-center">
              <Text className="text-score-11px font-bold text-amber-800">{BASE_ABBREV[r.base]}</Text>
            </View>
            <Text className="flex-1 text-score-13px text-gray-900" numberOfLines={1}>
              {r.name}
            </Text>
            <RunnerAction
              label="Steal"
              tone="bg-sky-50 border-sky-200"
              onPress={() => onSteal(r.base, r.runnerId)}
            />
            <RunnerAction
              label="Caught"
              tone="bg-rose-50 border-rose-200"
              onPress={() => onCaught(r.base, r.runnerId)}
            />
            <RunnerAction
              label="Wild pitch"
              tone="bg-amber-50 border-amber-200"
              onPress={() => onAdvance(r.base, r.runnerId, AdvanceReason.WILD_PITCH)}
            />
            <RunnerAction
              label="Passed ball"
              tone="bg-yellow-50 border-yellow-200"
              onPress={() => onAdvance(r.base, r.runnerId, AdvanceReason.PASSED_BALL)}
            />
            <RunnerAction
              label="Pickoff"
              tone="bg-slate-100 border-slate-300"
              onPress={() => setPickoffFor(r)}
            />
          </View>
        ))}
      </View>

      <PickoffOutcomeModal
        runner={pickoffFor}
        onPick={(outcome) => {
          if (pickoffFor) onPickoff(pickoffFor.base, pickoffFor.runnerId, outcome);
          setPickoffFor(null);
        }}
        onCancel={() => setPickoffFor(null)}
      />
    </View>
  );
}

/**
 * Standard notations for a caught stealing, by the base being stolen.
 * Offered as one tap because they cover nearly every one that happens; the
 * grid underneath handles the rest.
 */
const CS_PRESETS: Record<1 | 2 | 3, { seq: number[]; hint: string }[]> = {
  1: [
    { seq: [2, 4], hint: 'C to 2B' },
    { seq: [2, 6], hint: 'C to SS' },
  ],
  2: [
    { seq: [2, 5], hint: 'C to 3B' },
    { seq: [2, 6], hint: 'C to SS' },
  ],
  3: [
    { seq: [2], hint: 'C unassisted' },
    { seq: [1, 2], hint: 'P to C' },
  ],
};

const STOLEN_BASE_LABEL: Record<1 | 2 | 3, string> = { 1: '2nd', 2: '3rd', 3: 'home' };

/**
 * How the caught stealing was turned — 2-6, 2-4, 2-5.
 *
 * The sequence is optional: a scorer who only saw the out should not be
 * blocked from recording it, and an absent sequence reads as "not recorded"
 * rather than as a claim about the play.
 */
function CaughtStealingModal({
  runner,
  onRecord,
  onCancel,
}: {
  runner: { base: 1 | 2 | 3; runnerId: string; name: string } | null;
  onRecord: (sequence: number[]) => void;
  onCancel: () => void;
}) {
  const [sequence, setSequence] = useState<number[]>([]);

  useEffect(() => {
    if (runner) setSequence([]);
  }, [runner]);

  if (!runner) return null;
  const presets = CS_PRESETS[runner.base];

  return (
    <AppModal visible transparent animationType="slide" onRequestClose={onCancel}>
      <View className="flex-1 justify-end bg-black/50">
        <View className="bg-white rounded-t-2xl px-5 pb-8 pt-5" style={{ maxHeight: '90%' }}>
          <Text className="text-score-lg font-bold text-gray-900 mb-1">
            Caught stealing {STOLEN_BASE_LABEL[runner.base]}
          </Text>
          <Text className="text-score-sm text-gray-500 mb-4">
            {runner.name} — who made the play?
          </Text>

          <View className="flex-row items-center mb-4">
            <Text className="text-score-xs text-gray-500 w-16">Sequence</Text>
            <Text className="flex-1 text-score-2xl font-bold text-gray-900">
              {sequence.length > 0 ? formatFieldingSequence(sequence) : '—'}
            </Text>
            {sequence.length > 0 && (
              <TouchableOpacity
                onPress={() => setSequence((prev) => prev.slice(0, -1))}
                className="px-3 py-1.5 rounded-full bg-gray-100 border border-gray-200"
              >
                <Text className="text-score-xs font-semibold text-gray-700">Undo</Text>
              </TouchableOpacity>
            )}
          </View>

          <ScrollView indicatorStyle="black" style={{ maxHeight: 400 }}>
            <Text className="text-score-11px font-semibold text-gray-500 mb-2">COMMON</Text>
            <View className="flex-row gap-2 mb-5">
              {presets.map((preset) => (
                <TouchableOpacity
                  key={preset.seq.join('-')}
                  onPress={() => setSequence(preset.seq)}
                  className="px-4 py-2.5 rounded-xl bg-white border border-sky-300"
                >
                  <Text className="text-score-base font-bold text-sky-900">
                    {formatFieldingSequence(preset.seq)}
                  </Text>
                  <Text className="text-score-11px text-gray-500">{preset.hint}</Text>
                </TouchableOpacity>
              ))}
            </View>

            <Text className="text-score-11px font-semibold text-gray-500 mb-2">
              OR TAP FIELDERS IN ORDER
            </Text>
            <View className="flex-row flex-wrap gap-2">
              {FIELDING_POSITION_NUMBERS.map((pos) => (
                <TouchableOpacity
                  key={pos.number}
                  onPress={() => setSequence((prev) => [...prev, pos.number])}
                  className="rounded-xl bg-white border border-gray-300 px-3 py-2.5 items-center"
                  style={{ width: 84 }}
                >
                  <Text className="text-score-base font-bold text-gray-900">{pos.number}</Text>
                  <Text className="text-score-11px text-gray-500">{pos.abbr}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </ScrollView>

          <TouchableOpacity
            onPress={() => onRecord(sequence)}
            className="mt-5 rounded-xl py-4 items-center bg-rose-600"
          >
            <Text className="text-white font-bold text-score-base">
              Record out{sequence.length > 0 ? ` — ${formatFieldingSequence(sequence)}` : ''}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity className="mt-2 py-3 items-center" onPress={onCancel}>
            <Text className="text-gray-500 font-semibold">Cancel</Text>
          </TouchableOpacity>
        </View>
      </View>
    </AppModal>
  );
}

export type PickoffOutcome = 'safe' | 'out' | 'error';

/**
 * How the pickoff throw ended. Three results, and only one retires the
 * runner — a throw that gets away moves him up instead, which is the
 * opposite outcome and was previously unrecordable.
 */
function PickoffOutcomeModal({
  runner,
  onPick,
  onCancel,
}: {
  runner: { base: 1 | 2 | 3; runnerId: string; name: string } | null;
  onPick: (outcome: PickoffOutcome) => void;
  onCancel: () => void;
}) {
  // Only meaningful from 1st or 2nd; a runner on 3rd scores, handled below.
  const nextBase =
    runner && runner.base < 3 ? BASE_ABBREV[(runner.base + 1) as 2 | 3] : '';
  return (
    <AppModal visible={!!runner} transparent animationType="slide" onRequestClose={onCancel}>
      <View className="flex-1 justify-end bg-black/50">
        <View className="bg-white rounded-t-2xl px-5 pb-8 pt-5">
          <Text className="text-score-lg font-bold text-gray-900 mb-1">
            Pickoff at {runner ? BASE_ABBREV[runner.base] : ''}
          </Text>
          <Text className="text-score-sm text-gray-500 mb-4">
            {runner ? runner.name : ''} — how did the throw end?
          </Text>
          <View className="gap-3">
            <PickoffChoice
              label="Safe"
              sub="Runner gets back. Nothing changes."
              tone="bg-white border-slate-300"
              textTone="text-slate-800"
              onPress={() => onPick('safe')}
            />
            <PickoffChoice
              label="Out"
              sub="Runner is picked off."
              tone="bg-white border-rose-300"
              textTone="text-rose-800"
              onPress={() => onPick('out')}
            />
            <PickoffChoice
              label="Attempted, error"
              sub={
                runner?.base === 3
                  ? 'Throw gets away. Runner scores, charged as an error.'
                  : `Throw gets away. Runner takes ${nextBase}, charged as an error.`
              }
              tone="bg-white border-amber-300"
              textTone="text-amber-800"
              onPress={() => onPick('error')}
            />
          </View>
          <TouchableOpacity className="mt-4 py-3 items-center" onPress={onCancel}>
            <Text className="text-gray-500 font-semibold">Cancel</Text>
          </TouchableOpacity>
        </View>
      </View>
    </AppModal>
  );
}

function PickoffChoice({
  label,
  sub,
  tone,
  textTone,
  onPress,
}: {
  label: string;
  sub: string;
  tone: string;
  textTone: string;
  onPress: () => void;
}) {
  return (
    <TouchableOpacity className={`rounded-xl border px-5 py-4 ${tone}`} onPress={onPress}>
      <Text className={`font-semibold text-score-base ${textTone}`}>{label}</Text>
      <Text className="text-gray-500 text-score-xs mt-0.5">{sub}</Text>
    </TouchableOpacity>
  );
}

interface BattingOrderRow {
  playerId: string;
  battingOrder: number;
  name: string;
  /** player_position enum value, or null when the slot has no position. */
  position: string | null;
}

/** Scorecard abbreviations for the player_position enum. */
const POSITION_ABBREV: Record<string, string> = {
  pitcher: 'P',
  catcher: 'C',
  first_base: '1B',
  second_base: '2B',
  third_base: '3B',
  shortstop: 'SS',
  left_field: 'LF',
  center_field: 'CF',
  right_field: 'RF',
  designated_hitter: 'DH',
  infield: 'IF',
  outfield: 'OF',
  utility: 'UT',
};

/**
 * The batting team's order, at a glance.
 *
 * A scorer tracks two things between pitches: who is up, and how far the
 * order is from turning over. Both are position in a list, so the list is
 * the display — the batter at the plate and the hitter on deck are marked
 * in place rather than pulled out into separate readouts.
 */
function BattingOrderCard({
  title,
  rows,
  currentBatterId,
  onDeckBatterId,
  accent,
  headerRight,
}: {
  title: string;
  rows: BattingOrderRow[];
  currentBatterId: string | null;
  onDeckBatterId: string | null;
  accent: 'ours' | 'theirs';
  /** Controls for the batter at the plate, shown beside the title. */
  headerRight?: ReactNode;
}) {
  if (rows.length === 0) return null;
  // Our half and theirs read as two different cards, so the eye can tell
  // which book it is looking at without reading the header.
  const atBatRow = accent === 'ours' ? 'bg-emerald-50 border-emerald-200' : 'bg-slate-100 border-slate-300';
  const atBatText = accent === 'ours' ? 'text-emerald-900' : 'text-slate-900';
  const slotText = accent === 'ours' ? 'text-emerald-700' : 'text-slate-600';
  return (
    <View className="px-4 pt-2 pb-1 border-t border-gray-100">
      <View className="flex-row items-center mb-1">
        <Text
          className="flex-1 text-score-11px font-semibold text-gray-500"
          numberOfLines={1}
        >
          {title}
        </Text>
        {headerRight}
      </View>
      {/* No row gap and tight padding: a ten-deep order has to fit the pane
          without scrolling, or the scorer loses the bottom of the lineup at
          exactly the moment the order turns over. */}
      <View>
        {rows.map((row) => {
          const isAtBat = row.playerId === currentBatterId;
          const isOnDeck = !isAtBat && row.playerId === onDeckBatterId;
          return (
            <View
              key={`${row.battingOrder}-${row.playerId}`}
              className={`flex-row items-center rounded-md px-2 py-0.5 border ${
                isAtBat ? atBatRow : 'bg-transparent border-transparent'
              }`}
            >
              <Text
                className={`w-6 text-score-xs font-bold ${isAtBat ? slotText : 'text-gray-400'}`}
              >
                {row.battingOrder}
              </Text>
              <Text
                className={`flex-1 text-score-13px ${
                  isAtBat ? `font-bold ${atBatText}` : 'text-gray-800'
                }`}
                numberOfLines={1}
              >
                {row.name}
              </Text>
              {row.position && (
                <Text className="w-7 text-score-11px text-gray-400 text-right">
                  {POSITION_ABBREV[row.position] ?? ''}
                </Text>
              )}
              <Text className={`w-16 text-score-10px font-semibold text-right ${slotText}`}>
                {isAtBat ? 'AT BAT' : isOnDeck ? 'on deck' : ''}
              </Text>
            </View>
          );
        })}
      </View>
    </View>
  );
}

/**
 * Same rotation override as our own order, for the opposing lineup. Their
 * batting order drifts more than ours — the scorer is reading it off a
 * shouted announcement — so pointing at the right hitter matters.
 */
function OpponentBatterPickerModal({
  visible,
  slots,
  dueBatterId,
  selectedId,
  onSelect,
  onCancel,
}: {
  visible: boolean;
  slots: OpponentBatter[];
  dueBatterId: string | null;
  selectedId: string | null;
  onSelect: (playerId: string) => void;
  onCancel: () => void;
}) {
  return (
    <AppModal visible={visible} transparent animationType="slide" onRequestClose={onCancel}>
      <View className="flex-1 justify-end bg-black/50">
        <View className="bg-white rounded-t-2xl px-5 pb-8 pt-5" style={{ maxHeight: '75%' }}>
          <Text className="text-score-lg font-bold text-gray-900 mb-1">Opponent at the plate</Text>
          <Text className="text-score-sm text-gray-500 mb-4">
            Pick who is batting. The rotation resumes from this batter after
            the plate appearance completes.
          </Text>
          <ScrollView indicatorStyle="black" className="max-h-96">
            <View className="gap-2">
              {slots.map((slot) => {
                const isSelected = slot.playerId === selectedId;
                const isDue = slot.playerId === dueBatterId;
                return (
                  <TouchableOpacity
                    key={slot.playerId}
                    className={`flex-row items-center rounded-xl px-4 py-3 border ${
                      isSelected ? 'bg-slate-600 border-slate-700' : 'bg-white border-gray-300'
                    }`}
                    onPress={() => onSelect(slot.playerId)}
                  >
                    <Text className={`w-8 font-bold ${isSelected ? 'text-white' : 'text-gray-400'}`}>
                      {slot.battingOrder}
                    </Text>
                    <Text className={`flex-1 font-semibold ${isSelected ? 'text-white' : 'text-gray-900'}`}>
                      {slot.name}
                    </Text>
                    {isDue && (
                      <Text className={`text-score-xs font-semibold ${isSelected ? 'text-slate-100' : 'text-slate-600'}`}>
                        due up
                      </Text>
                    )}
                  </TouchableOpacity>
                );
              })}
            </View>
          </ScrollView>
          <TouchableOpacity
            className="mt-4 rounded-xl px-5 py-3 bg-gray-100 items-center"
            onPress={onCancel}
          >
            <Text className="text-gray-700 font-semibold">Cancel</Text>
          </TouchableOpacity>
        </View>
      </View>
    </AppModal>
  );
}

/**
 * Drop a batter for the rest of the game (lineup contraction) — either
 * side's, no sub needed. Kept behind the lineup header's "Drop" control
 * rather than always on screen, so a scroll past the lineup can't drop
 * someone. Each row carries the reason it is disabled (on base, last batter,
 * mid plate appearance); the sheet closes once a drop is recorded.
 */
function RemoveBatterModal({
  visible,
  side,
  onSideChange,
  betweenPlateAppearances,
  rows,
  saving,
  onRemove,
  onCancel,
}: {
  visible: boolean;
  side: 'us' | 'opponent';
  onSideChange: (side: 'us' | 'opponent') => void;
  betweenPlateAppearances: boolean;
  rows: { slot: { playerId: string; battingOrder: number }; name: string; reason: string | null }[];
  saving: boolean;
  onRemove: (slot: { playerId: string; battingOrder: number }) => void;
  onCancel: () => void;
}) {
  return (
    <AppModal visible={visible} transparent animationType="slide" onRequestClose={onCancel}>
      <View className="flex-1 justify-end bg-black/50">
        <View className="bg-white rounded-t-2xl px-5 pb-8 pt-5" style={{ maxHeight: '75%' }}>
          <Text className="text-score-lg font-bold text-gray-900 mb-1">Drop a batter</Text>
          <Text className="text-score-sm text-gray-500 mb-4">
            {betweenPlateAppearances
              ? 'They are out of the order for the rest of the game; no sub is needed. If the order falls below 9, their spot comes up after the last batter and you choose whether to take an automatic out.'
              : 'Finish the current plate appearance before changing the batting order.'}
          </Text>
          <View className="flex-row mb-3 rounded-xl bg-gray-100 p-1">
            {(['us', 'opponent'] as const).map((option) => (
              <TouchableOpacity
                key={option}
                onPress={() => onSideChange(option)}
                className={`flex-1 items-center rounded-lg py-2 ${side === option ? 'bg-white' : ''}`}
              >
                <Text className={`font-semibold ${side === option ? 'text-gray-900' : 'text-gray-500'}`}>
                  {option === 'us' ? 'Our lineup' : 'Opponent lineup'}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
          <ScrollView indicatorStyle="black" className="max-h-96">
            <View className="gap-2">
              {rows.map(({ slot, name, reason }) => (
                <TouchableOpacity
                  key={slot.battingOrder}
                  disabled={!!reason || saving}
                  onPress={() => onRemove(slot)}
                  className={`flex-row items-center rounded-xl px-4 py-3 border ${
                    reason ? 'bg-gray-50 border-gray-200' : 'bg-white border-gray-300'
                  }`}
                >
                  <Text className="w-8 font-bold text-gray-400">{slot.battingOrder}</Text>
                  <Text className={`flex-1 font-semibold ${reason ? 'text-gray-400' : 'text-gray-900'}`}>
                    {name}
                  </Text>
                  <Text className={`text-score-xs font-semibold ${reason ? 'text-gray-400' : 'text-red-600'}`}>
                    {reason ?? 'Drop'}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          </ScrollView>
          <TouchableOpacity
            className="mt-4 rounded-xl px-5 py-3 bg-gray-100 items-center"
            onPress={onCancel}
          >
            <Text className="text-gray-700 font-semibold">Cancel</Text>
          </TouchableOpacity>
        </View>
      </View>
    </AppModal>
  );
}

/**
 * Add a batter to an order mid-game — either side's.
 *
 * Two ways in, because a scorer meets a new batter two ways: someone already
 * on a tracked roster, or a name and number read off a shirt. The second is
 * the common one at the field, so it is not hidden behind the first.
 */
function AddBatterModal({
  visible,
  title,
  teamName,
  rosterLabel,
  roster,
  topOfOrder = null,
  allowUnknownPlayer = false,
  noun = 'batter',
  onSubmit,
  onCancel,
}: {
  visible: boolean;
  title: string;
  /** Whose order (or mound) this adds to. "+ Batter" follows the batting
   *  side, so the sheet names the team rather than saying "their order". */
  teamName: string;
  rosterLabel: string;
  roster: Array<{ id: string; name: string }>;
  /** League games: offer adding a batter nobody can name, jersey optional. */
  allowUnknownPlayer?: boolean;
  /** What is being added: 'batter' goes to the end of the order, 'pitcher'
   *  takes the mound and joins no order. */
  noun?: 'batter' | 'pitcher';
  /** "Who's up?" after a partial order's last batter: the order turning over
   *  is offered first, ahead of adding someone new. */
  topOfOrder?: { name: string; onPick: () => void } | null;
  onSubmit: (
    input:
      | { kind: 'roster'; opponentPlayerId: string }
      | { kind: 'new'; firstName: string; lastName: string; jerseyNumber: string },
  ) => Promise<string | null>;
  onCancel: () => void;
}) {
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [jersey, setJersey] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const copy = addPlayerSheetCopy(noun, teamName);
  const scrollRef = useRef<ScrollView>(null);
  const newBatterOffsetY = useRef(0);
  const isTypingNewBatter = useRef(false);

  // With the keyboard up the sheet shrinks to the space above it — on an iPad
  // in landscape that is only a few rows — and the scroll would still sit at
  // the top, showing "back to the top" with the fields being typed into below
  // the fold. Scroll the fields and their button to the top instead (the
  // section label goes just out of view, so the button is not clipped).
  // Called on focus and again once the keyboard has finished showing: the
  // shrink lands after the focus, and a scroll issued before it is clamped to
  // the taller, pre-keyboard scroll range.
  const revealNewBatterFields = useCallback(() => {
    if (!isTypingNewBatter.current) return;
    scrollRef.current?.scrollTo({ y: newBatterOffsetY.current, animated: true });
  }, []);
  const newBatterFieldFocusProps = {
    onFocus: () => {
      isTypingNewBatter.current = true;
      revealNewBatterFields();
    },
    onBlur: () => {
      isTypingNewBatter.current = false;
    },
  };

  useEffect(() => {
    if (!visible) return;
    const subscription = Keyboard.addListener('keyboardDidShow', revealNewBatterFields);
    return () => subscription.remove();
  }, [visible, revealNewBatterFields]);

  // Clear between openings so a previous entry (or error) never bleeds into
  // the next batter the scorer adds.
  useEffect(() => {
    if (!visible) return;
    setFirstName('');
    setLastName('');
    setJersey('');
    setError(null);
    setBusy(false);
  }, [visible]);

  async function run(
    input:
      | { kind: 'roster'; opponentPlayerId: string }
      | { kind: 'new'; firstName: string; lastName: string; jerseyNumber: string },
  ) {
    if (busy) return;
    setBusy(true);
    try {
      setError(await onSubmit(input));
    } catch (err) {
      // A rejected write would otherwise leave busy=true, disabling every
      // button in the modal until it is closed and reopened.
      console.warn(`AddBatterModal submit failed title=${title}:`, err);
      setError(`Could not add the ${noun}. Try again.`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <AppModal visible={visible} transparent animationType="slide" onRequestClose={onCancel}>
      {/* Keeps the sheet above the keyboard — without it the keyboard covers the
          whole sheet on an iPad in landscape. On Android, AppModal keeps
          the sheet above the keyboard, so it needs no behavior here. */}
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        className="flex-1 justify-end bg-black/50"
      >
        <View className="bg-white rounded-t-2xl px-5 pb-8 pt-5" style={{ maxHeight: '85%' }}>
          <Text className="text-score-lg font-bold text-gray-900 mb-1">{title}</Text>
          <Text className="text-score-sm text-gray-500 mb-4">
            {copy.lead}{' '}
            Saves on the device — it reaches the server whenever you have signal.
          </Text>

          {error && (
            <View className="mb-3 px-3 py-2 rounded-lg bg-red-50 border border-red-200">
              <Text className="text-score-sm text-red-700">{error}</Text>
            </View>
          )}

          <ScrollView
            indicatorStyle="black"
            ref={scrollRef}
            className="max-h-96"
            keyboardShouldPersistTaps="handled"
          >
            {topOfOrder && (
              <>
                <Text className="text-score-xs font-semibold text-gray-500 mb-2">BACK TO THE TOP</Text>
                <TouchableOpacity
                  disabled={busy}
                  onPress={topOfOrder.onPick}
                  className="rounded-xl px-4 py-3 mb-6 bg-sky-50 border border-sky-300"
                >
                  <Text className="text-sky-900 font-semibold text-score-base">{topOfOrder.name}</Text>
                  <Text className="text-score-xs text-sky-700">Leads off the order again</Text>
                </TouchableOpacity>
              </>
            )}
            <Text className="text-score-xs font-semibold text-gray-500 mb-2">
              {noun === 'pitcher' ? 'NEW PITCHER' : 'NEW BATTER'}
            </Text>
            <View
              onLayout={(event) => {
                newBatterOffsetY.current = event.nativeEvent.layout.y;
              }}
            >
              <View className="flex-row gap-2">
                <TextInput
                  keyboardAppearance="light"
                  value={jersey}
                  onChangeText={setJersey}
                  placeholder="##"
                  {...newBatterFieldFocusProps}
                  keyboardType="number-pad"
                  className="w-16 rounded-xl border border-gray-300 px-3 py-3 text-score-base text-gray-900"
                />
                <TextInput
                  keyboardAppearance="light"
                  value={firstName}
                  onChangeText={setFirstName}
                  placeholder="First"
                  {...newBatterFieldFocusProps}
                  autoCapitalize="words"
                  className="flex-1 rounded-xl border border-gray-300 px-3 py-3 text-score-base text-gray-900"
                />
                <TextInput
                  keyboardAppearance="light"
                  value={lastName}
                  onChangeText={setLastName}
                  placeholder="Last"
                  {...newBatterFieldFocusProps}
                  autoCapitalize="words"
                  className="flex-1 rounded-xl border border-gray-300 px-3 py-3 text-score-base text-gray-900"
                />
              </View>
              <TouchableOpacity
                disabled={busy}
                onPress={() => run({ kind: 'new', firstName, lastName, jerseyNumber: jersey })}
                className={`mt-3 rounded-xl py-3 items-center ${busy ? 'bg-slate-300' : 'bg-slate-700'}`}
              >
                <Text className="text-white font-semibold">{copy.submit}</Text>
              </TouchableOpacity>
              <Text className="text-score-xs text-gray-400 mt-2">
                A jersey number on its own is enough — you can add the name later.
              </Text>
              {allowUnknownPlayer && (
                <>
                  <TouchableOpacity
                    disabled={busy}
                    onPress={() => run({ kind: 'new', firstName: '', lastName: '', jerseyNumber: jersey })}
                    className="mt-3 rounded-xl py-3 items-center bg-white border border-slate-300"
                  >
                    <Text className="text-slate-800 font-semibold">Unknown player</Text>
                  </TouchableOpacity>
                  <Text className="text-score-xs text-gray-400 mt-2">
                    Not sure who it is? Add them as unknown (the jersey number
                    helps if you have it) and match them to their roster after the game.
                  </Text>
                </>
              )}
            </View>

            {roster.length > 0 && (
              <>
                <Text className="text-score-xs font-semibold text-gray-500 mt-6 mb-2">
                  {rosterLabel}
                </Text>
                <View className="gap-2">
                  {roster.map((p) => (
                    <TouchableOpacity
                      key={p.id}
                      disabled={busy}
                      className="rounded-xl px-4 py-3 bg-white border border-slate-300"
                      onPress={() => run({ kind: 'roster', opponentPlayerId: p.id })}
                    >
                      <Text className="text-slate-800 font-semibold text-score-base">{p.name}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </>
            )}
          </ScrollView>

          <TouchableOpacity
            className="mt-4 rounded-xl px-5 py-3 bg-gray-100 items-center"
            onPress={onCancel}
          >
            <Text className="text-gray-700 font-semibold">Cancel</Text>
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    </AppModal>
  );
}

/** Checkbox-style row for the Start Game "what to track" step. */
function TrackingToggle({
  label,
  hint,
  value,
  onToggle,
}: {
  label: string;
  hint: string;
  value: boolean;
  onToggle: () => void;
}) {
  return (
    <TouchableOpacity
      accessibilityRole="checkbox"
      accessibilityState={{ checked: value }}
      className={`flex-row items-center rounded-xl px-4 py-3 border ${
        value ? 'bg-emerald-50 border-emerald-500' : 'bg-white border-gray-300'
      }`}
      onPress={onToggle}
    >
      <View
        className={`w-6 h-6 rounded-md items-center justify-center mr-3 border ${
          value ? 'bg-emerald-600 border-emerald-700' : 'bg-white border-gray-400'
        }`}
      >
        {value ? <Text className="text-white text-score-xs font-bold">✓</Text> : null}
      </View>
      <View className="flex-1">
        <Text className="text-gray-900 font-semibold">{label}</Text>
        <Text className="text-gray-500 text-score-xs mt-0.5">{hint}</Text>
      </View>
    </TouchableOpacity>
  );
}

function LineupSetupModal({
  visible,
  roster,
  maxBatters,
  initialPitcherId = null,
  initialBattingOrder = [],
  opponentName,
  opponentRoster,
  initialOpponentPitcherId = null,
  allowUnknownOpponentPitcher = false,
  startAtTracking = false,
  planTracking,
  onCancel,
  onSubmit,
}: {
  visible: boolean;
  roster: RosterPlayer[];
  /** League cap on batting-order slots (getMaxBattingOrder) — expanded
   *  lineups can exceed nine. */
  maxBatters: number;
  /** Prefill from the saved lineup (position = pitcher / saved order). */
  initialPitcherId?: string | null;
  initialBattingOrder?: string[];
  /** The other team, for the required "Their starting pitcher" step. */
  opponentName: string;
  /** Their players this game may pick (visibleOpponentRoster), named. */
  opponentRoster: Array<{ id: string; name: string }>;
  /** Their saved lineup's pitcher, preselected. */
  initialOpponentPitcherId?: string | null;
  /** League games: their pitcher may be added as an unknown player. */
  allowUnknownOpponentPitcher?: boolean;
  /** Open on the tracking step (or their pitcher, when it isn't known yet):
   *  the saved lineup is complete. */
  startAtTracking?: boolean;
  /** Toggles the team's plan allows; the others are hidden and recorded off. */
  planTracking: PlanTracking;
  onCancel: () => void;
  onSubmit: (
    pitcherId: string,
    battingOrder: string[],
    tracking: { pitchType: boolean; pitchLocation: boolean; hitLocation: boolean },
    opponentPitcher: OpponentPitcherChoice,
  ) => void;
}) {
  const [pitcherId, setPitcherId] = useState<string | null>(null);
  // Order is the source of truth: tapping a player appends them and shows
  // their slot number; tapping a selected player removes them. Slot 1 is
  // the leadoff batter — see buildGameStartPayload / deriveLeadoffFromOrder.
  const [battingOrder, setBattingOrder] = useState<string[]>([]);
  const [step, setStep] = useState<'pitcher' | 'batter' | 'theirPitcher' | 'tracking'>('pitcher');
  // Their starting pitcher: a roster pick, or someone typed in ('new').
  const [chosenTheirPick, setTheirPick] = useState<{ kind: 'roster'; id: string } | { kind: 'new' } | null>(null);
  const [theirFirstName, setTheirFirstName] = useState('');
  const [theirLastName, setTheirLastName] = useState('');
  const [theirJersey, setTheirJersey] = useState('');
  const [trackPitchType, setTrackPitchType] = useState(true);
  const [trackPitchLocation, setTrackPitchLocation] = useState(false);
  // On by default: the coach asked for hit location, and Skip keeps a play
  // the scorer didn't see from costing more than one tap.
  const [trackHitLocation, setTrackHitLocation] = useState(true);

  // Reset only on the transition to open. initialPitcherId and
  // initialBattingOrder derive from the live game_lineups observation, so a
  // sync landing while the wizard is open gives them new values — resetting
  // then would wipe the coach's in-progress picks and send them back to the
  // first step. Reopening still starts from the latest saved lineup.
  const wasVisibleRef = useRef(false);
  useEffect(() => {
    if (visible && !wasVisibleRef.current) {
      setPitcherId(initialPitcherId);
      setBattingOrder(initialBattingOrder);
      // Left unset: the default is derived from the latest roster below, so
      // a roster that loads after the wizard opens still shows (and its P is
      // still preselected).
      setTheirPick(null);
      setTheirFirstName('');
      setTheirLastName('');
      setTheirJersey('');
      setStep(startAtTracking ? (initialOpponentPitcherId ? 'tracking' : 'theirPitcher') : 'pitcher');
      setTrackPitchType(true);
      setTrackPitchLocation(false);
      setTrackHitLocation(true);
    }
    wasVisibleRef.current = visible;
  }, [visible, initialPitcherId, initialBattingOrder, initialOpponentPitcherId, startAtTracking]);

  const onPitcherStep = step === 'pitcher';
  const onBatterStep = step === 'batter';
  const onTheirPitcherStep = step === 'theirPitcher';
  const onTrackingStep = step === 'tracking';
  // Until the scorer picks: their lineup's P, else (no roster to pick from)
  // the typed-in entry. Never a blank unknown player on a league game, which
  // the scorer must choose on purpose.
  const theirPick =
    chosenTheirPick ??
    (initialOpponentPitcherId && opponentRoster.some((p) => p.id === initialOpponentPitcherId)
      ? ({ kind: 'roster', id: initialOpponentPitcherId } as const)
      : opponentRoster.length === 0 && !allowUnknownOpponentPitcher
        ? ({ kind: 'new' } as const)
        : null);
  const opponentPitcherChoice: OpponentPitcherChoice | null =
    theirPick?.kind === 'roster'
      ? { kind: 'roster', opponentPlayerId: theirPick.id }
      : theirPick?.kind === 'new'
        ? { kind: 'new', firstName: theirFirstName, lastName: theirLastName, jerseyNumber: theirJersey }
        : null;
  const theirPitcherChosen = isOpponentPitcherChoiceComplete(opponentPitcherChoice, allowUnknownOpponentPitcher);
  // The tracking step is satisfiable on its own — tracking nothing is a valid
  // choice — but Start Game still needs every earlier answer.
  const canAdvance = onTrackingStep
    ? pitcherId !== null && battingOrder.length > 0 && theirPitcherChosen
    : onPitcherStep
      ? pitcherId !== null
      : onBatterStep
        ? battingOrder.length > 0
        : theirPitcherChosen;
  const stepNumber = onPitcherStep ? 1 : onBatterStep ? 2 : onTheirPitcherStep ? 3 : 4;
  const label = (p: RosterPlayer) =>
    `${p.jerseyNumber !== undefined ? `#${p.jerseyNumber} ` : ''}${p.name}`;
  const pitcher = roster.find((p) => p.id === pitcherId);
  const theirPitcherLabel =
    theirPick?.kind === 'roster'
      ? opponentRoster.find((p) => p.id === theirPick.id)?.name ?? null
      : theirPick?.kind === 'new' && theirPitcherChosen
        ? [theirJersey.trim() ? `#${theirJersey.trim()}` : '', theirFirstName.trim(), theirLastName.trim()]
            .filter(Boolean)
            .join(' ') || 'Unknown player'
        : null;

  return (
    <AppModal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onCancel}
    >
      {/* Keeps the sheet above the keyboard while their pitcher's name is
          typed (as AddBatterModal does); AppModal handles Android. */}
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        className="flex-1 justify-end bg-black/50"
      >
        <View className="bg-white rounded-t-2xl" style={{ maxHeight: '85%' }}>
          {/* Header — fixed height */}
          <View className="px-5 pt-5 pb-3">
            <Text className="text-score-xs font-semibold text-gray-400 uppercase tracking-wide mb-1">
              Step {stepNumber} of 4
            </Text>
            <Text className="text-score-xl font-bold text-gray-900">
              {onPitcherStep
                ? "Who's pitching?"
                : onBatterStep
                  ? 'Set your batting order'
                  : onTheirPitcherStep
                    ? `Who's pitching for ${opponentName}?`
                    : 'What do you want to track?'}
            </Text>
            {onTheirPitcherStep ? (
              <Text className="text-score-sm text-gray-500 mt-1">
                Their starting pitcher is required, so every pitch they throw is counted.
              </Text>
            ) : null}
            {onBatterStep ? (
              <Text className="text-score-sm text-gray-500 mt-1">
                Tap a name to add them to the order, tap again to remove. Up
                to {maxBatters}; slot 1 leads off.
              </Text>
            ) : null}
            {!onPitcherStep && pitcher ? (
              <Text className="text-score-sm text-gray-500 mt-1">
                Pitcher: {label(pitcher)}
              </Text>
            ) : null}
            {onTrackingStep && theirPitcherLabel ? (
              <Text className="text-score-sm text-gray-500 mt-1">
                {opponentName} pitcher: {theirPitcherLabel}
              </Text>
            ) : null}
          </View>

          {/* Roster — the only part that scrolls. flexShrink:1 is required:
              React Native defaults flexShrink to 0, so without it this grows
              past the sheet's maxHeight and pushes the footer off-screen. */}
          {onTheirPitcherStep ? (
            <ScrollView
              indicatorStyle="black"
              className="px-5"
              style={{ flexShrink: 1 }}
              keyboardShouldPersistTaps="handled"
            >
              <View className="gap-2 pb-2">
                {opponentRoster.length > 0 && (
                  <Text className="text-score-xs font-semibold text-gray-500">ON THEIR ROSTER</Text>
                )}
                {opponentRoster.map((p) => {
                  const isSelected = theirPick?.kind === 'roster' && theirPick.id === p.id;
                  return (
                    <TouchableOpacity
                      key={p.id}
                      className={`flex-row items-center justify-between rounded-xl px-4 py-3 border ${
                        isSelected ? 'bg-blue-600 border-blue-700' : 'bg-white border-gray-300'
                      }`}
                      onPress={() => setTheirPick({ kind: 'roster', id: p.id })}
                    >
                      <Text className={isSelected ? 'text-white font-semibold' : 'text-gray-900 font-semibold'}>
                        {p.name}
                      </Text>
                      {isSelected ? <Text className="text-white font-bold">✓</Text> : null}
                    </TouchableOpacity>
                  );
                })}
                <TouchableOpacity
                  accessibilityRole="radio"
                  accessibilityState={{ selected: theirPick?.kind === 'new' }}
                  className={`rounded-xl px-4 py-3 border ${
                    theirPick?.kind === 'new' ? 'bg-blue-50 border-blue-600' : 'bg-white border-gray-300'
                  } ${opponentRoster.length > 0 ? 'mt-2' : ''}`}
                  onPress={() => setTheirPick({ kind: 'new' })}
                >
                  <Text className="text-gray-900 font-semibold">
                    {opponentRoster.length > 0 ? 'Someone not on their roster' : 'Add their pitcher'}
                  </Text>
                  <Text className="text-gray-500 text-score-xs mt-0.5">
                    {allowUnknownOpponentPitcher
                      ? 'A jersey number is enough. Leave it all blank to add an unknown player and match them after the game.'
                      : 'A jersey number on its own is enough — you can add the name later.'}
                  </Text>
                </TouchableOpacity>
                {theirPick?.kind === 'new' && (
                  <View className="flex-row gap-2">
                    <TextInput
                      keyboardAppearance="light"
                      value={theirJersey}
                      onChangeText={setTheirJersey}
                      placeholder="##"
                      keyboardType="number-pad"
                      className="w-16 rounded-xl border border-gray-300 px-3 py-3 text-score-base text-gray-900"
                    />
                    <TextInput
                      keyboardAppearance="light"
                      value={theirFirstName}
                      onChangeText={setTheirFirstName}
                      placeholder="First"
                      autoCapitalize="words"
                      className="flex-1 rounded-xl border border-gray-300 px-3 py-3 text-score-base text-gray-900"
                    />
                    <TextInput
                      keyboardAppearance="light"
                      value={theirLastName}
                      onChangeText={setTheirLastName}
                      placeholder="Last"
                      autoCapitalize="words"
                      className="flex-1 rounded-xl border border-gray-300 px-3 py-3 text-score-base text-gray-900"
                    />
                  </View>
                )}
              </View>
            </ScrollView>
          ) : onTrackingStep ? (
            <ScrollView indicatorStyle="black" className="px-5" style={{ flexShrink: 1 }}>
              <Text className="text-score-sm text-gray-500 mb-4">
                Anything you turn off is hidden while scoring, so the buttons
                stay out of your way. You can still record the game without it.
              </Text>
              <View className="gap-2 pb-2">
                {planTracking.pitchTypeLocation && (
                  <>
                    <TrackingToggle
                      label="Pitch type"
                      hint="FB, CB, SL… tagged on each pitch"
                      value={trackPitchType}
                      onToggle={() => setTrackPitchType((v) => !v)}
                    />
                    <TrackingToggle
                      label="Pitch location"
                      hint="Where it crossed the zone, on a 3×3 grid"
                      value={trackPitchLocation}
                      onToggle={() => setTrackPitchLocation((v) => !v)}
                    />
                  </>
                )}
                {planTracking.sprayCharts && (
                  <TrackingToggle
                    label="Hit location"
                    hint="Where each ball in play went, and who fielded it"
                    value={trackHitLocation}
                    onToggle={() => setTrackHitLocation((v) => !v)}
                  />
                )}
                {!planTracking.pitchTypeLocation && !planTracking.sprayCharts && (
                  <Text className="text-score-sm text-gray-500">
                    Pitch type, pitch location and hit location aren&apos;t on this team&apos;s plan.
                  </Text>
                )}
              </View>
            </ScrollView>
          ) : roster.length === 0 ? (
            <Text className="text-gray-500 text-score-sm px-5 py-4">
              No players loaded. Sync the roster first.
            </Text>
          ) : (
            <ScrollView indicatorStyle="black" className="px-5" style={{ flexShrink: 1 }}>
              <View className="gap-2 pb-2">
                {roster.map((p) => {
                  if (onPitcherStep) {
                    const isSelected = pitcherId === p.id;
                    return (
                      <TouchableOpacity
                        key={p.id}
                        className={`flex-row items-center justify-between rounded-xl px-4 py-3 border ${
                          isSelected ? 'bg-blue-600 border-blue-700' : 'bg-white border-gray-300'
                        }`}
                        onPress={() => setPitcherId(p.id)}
                      >
                        <Text
                          className={
                            isSelected ? 'text-white font-semibold' : 'text-gray-900 font-semibold'
                          }
                        >
                          {label(p)}
                        </Text>
                        {isSelected ? (
                          <Text className="text-white font-bold">✓</Text>
                        ) : null}
                      </TouchableOpacity>
                    );
                  }

                  // Batter step: multi-select and ordered. The badge shows
                  // the player's slot number (their index + 1) instead of a
                  // checkmark, so the order forms visibly as the coach taps.
                  // Unselected players are disabled once the order hits the
                  // league cap — matches toggleBattingOrderSlot's no-op.
                  const slotIndex = battingOrder.indexOf(p.id);
                  const isSelected = slotIndex !== -1;
                  const atCap = !isSelected && battingOrder.length >= maxBatters;
                  return (
                    <TouchableOpacity
                      key={p.id}
                      disabled={atCap}
                      className={`flex-row items-center justify-between rounded-xl px-4 py-3 border ${
                        isSelected
                          ? 'bg-green-600 border-green-700'
                          : atCap
                            ? 'bg-gray-50 border-gray-200'
                            : 'bg-white border-gray-300'
                      }`}
                      onPress={() =>
                        setBattingOrder((prev) => toggleBattingOrderSlot(prev, p.id, maxBatters))
                      }
                    >
                      <Text
                        className={
                          isSelected
                            ? 'text-white font-semibold'
                            : atCap
                              ? 'text-gray-400 font-semibold'
                              : 'text-gray-900 font-semibold'
                        }
                      >
                        {label(p)}
                      </Text>
                      {isSelected ? (
                        <View className="w-6 h-6 rounded-full bg-white items-center justify-center">
                          <Text className="text-green-700 font-bold text-score-xs">{slotIndex + 1}</Text>
                        </View>
                      ) : null}
                    </TouchableOpacity>
                  );
                })}
              </View>
            </ScrollView>
          )}

          {/* Footer — fixed, always reachable */}
          <View className="flex-row gap-3 px-5 pt-3 pb-8 border-t border-gray-200">
            <TouchableOpacity
              className="flex-1 rounded-xl px-5 py-3 bg-gray-100 items-center"
              onPress={() => {
                if (onPitcherStep) onCancel();
                else if (onBatterStep) setStep('pitcher');
                else if (onTheirPitcherStep) setStep('batter');
                else setStep('theirPitcher');
              }}
            >
              <Text className="text-gray-700 font-semibold">
                {onPitcherStep ? 'Cancel' : 'Back'}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              className={`flex-1 rounded-xl px-5 py-3 items-center ${
                canAdvance ? 'bg-emerald-600' : 'bg-emerald-300'
              }`}
              disabled={!canAdvance}
              onPress={() => {
                if (!canAdvance) return;
                if (onPitcherStep) {
                  setStep('batter');
                } else if (onBatterStep) {
                  setStep('theirPitcher');
                } else if (onTheirPitcherStep) {
                  setStep('tracking');
                } else if (pitcherId && battingOrder.length > 0 && opponentPitcherChoice && theirPitcherChosen) {
                  onSubmit(
                    pitcherId,
                    battingOrder,
                    {
                      pitchType: planTracking.pitchTypeLocation && trackPitchType,
                      pitchLocation: planTracking.pitchTypeLocation && trackPitchLocation,
                      hitLocation: planTracking.sprayCharts && trackHitLocation,
                    },
                    opponentPitcherChoice,
                  );
                }
              }}
            >
              <Text className="text-white font-semibold">
                {onTrackingStep ? 'Start Game' : 'Next'}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </KeyboardAvoidingView>
    </AppModal>
  );
}
