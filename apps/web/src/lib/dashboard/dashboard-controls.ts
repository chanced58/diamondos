import { isScorerRole } from '@baseball/shared';
import type { GameViewer } from '@/lib/services/games/authorize';

export interface DashboardControlsInput {
  /** The viewer on the active team; scheduling stays with it. */
  activeTeamViewer: GameViewer | null;
  /**
   * The viewer on the team of the game the Next up card shows, which in the
   * league view may be another team's game. Null when there is no next game
   * or the viewer may not open it.
   */
  nextGameViewer: GameViewer | null;
  /** League staff scoring a league game's home row (`authorizeLeagueGameScorer`). */
  leagueScorerOfNextGame: boolean;
}

export interface DashboardControls {
  /** "Start scoring" on the Next up card: the game page's own `canScore`. */
  canStartScoring: boolean;
  /** "Set lineup" on the Next up card: the lineup page's own gate. */
  canSetLineup: boolean;
  /** "Schedule a game" when nothing is scheduled. */
  canSchedule: boolean;
}

/**
 * Which game controls the dashboard offers, each matching the page it opens.
 * "Start scoring" opens the game page, which offers scoring to coaches
 * (platform admins included) and scorekeepers of the game's team. "Set lineup"
 * opens the lineup page, which takes a scorer seat on the game's team (so not
 * a platform admin with no seat) or league staff on a league game's home row.
 * Scheduling is for coaches of the active team. Players, parents and other
 * members see none of them.
 */
export function dashboardControls(input: DashboardControlsInput): DashboardControls {
  const { activeTeamViewer, nextGameViewer, leagueScorerOfNextGame } = input;
  return {
    canStartScoring: !!nextGameViewer && (nextGameViewer.isCoach || isScorerRole(nextGameViewer.role)),
    canSetLineup: hasScorerSeat(nextGameViewer) || leagueScorerOfNextGame,
    canSchedule: !!activeTeamViewer?.isCoach,
  };
}

/** Whether the viewer holds a coach or scorekeeper seat on the team. */
export function hasScorerSeat(viewer: GameViewer | null): boolean {
  return !!viewer?.role && isScorerRole(viewer.role);
}
