import { leagueSwitchDestination } from '@/lib/league-admin/league-switch-destination';

export type WorkspaceDestinationTarget =
  | { kind: 'team' }
  | { kind: 'league'; id: string }
  | { kind: 'organization'; slug: string };

/**
 * Pure: where the workspace selector sends the user after a switch. A league
 * switch on a league admin page keeps that page (with the new league);
 * anywhere else it opens League Admin, which sends an unfinished league to setup.
 */
export function workspaceDestination(
  target: WorkspaceDestinationTarget,
  pathname: string,
  search: string,
): string {
  switch (target.kind) {
    case 'team':
      return '/dashboard';
    case 'league':
      return (
        leagueSwitchDestination(pathname, new URLSearchParams(search), target.id) ??
        `/league/admin?leagueId=${encodeURIComponent(target.id)}`
      );
    case 'organization':
      return `/organization/${encodeURIComponent(target.slug)}`;
  }
}
