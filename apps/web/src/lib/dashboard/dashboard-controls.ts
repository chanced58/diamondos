import { isScorerRole } from '@baseball/shared';
import type { GameViewer } from '@/lib/services/games/authorize';

export interface DashboardControls {
  /** "Start scoring" and "Set lineup" on the Next up card. */
  canScore: boolean;
  /** "Schedule a game" when nothing is scheduled. */
  canSchedule: boolean;
}

/**
 * Which game controls the dashboard offers. Scoring and lineups are for the
 * people who run the book (coaches and scorekeepers, `isScorerRole`), and
 * scheduling for coaches, so players, parents and other members see neither.
 * A platform admin who entered the team counts as a coach, as the game pages
 * let them in.
 */
export function dashboardControls(viewer: GameViewer | null): DashboardControls {
  if (!viewer) return { canScore: false, canSchedule: false };
  return {
    canScore: viewer.isCoach || isScorerRole(viewer.role),
    canSchedule: viewer.isCoach,
  };
}
