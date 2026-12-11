import type { Workspace, WorkspaceOptions } from './resolve-workspace';
import { contextKindForPath, organizationSlugForPath } from './workspace-paths';

export interface WorkspacePage {
  pathname: string;
  /** The page's `leagueId` query parameter. */
  leagueId: string | null;
  isPlatformAdmin: boolean;
}

/**
 * Pure: whether the sidebar's workspace fits the page on screen. Next keeps
 * the `(app)` layout across client navigations, so the workspace it resolved
 * from the previous page can go stale; the sidebar refreshes once when this is
 * false. A page whose context the user doesn't hold always matches, since the
 * layout falls back to another workspace for it anyway (no refresh would help).
 */
export function workspaceMatchesPage(
  workspace: Workspace | null,
  options: WorkspaceOptions,
  page: WorkspacePage,
): boolean {
  const kind = contextKindForPath(page.pathname, { isPlatformAdmin: page.isPlatformAdmin });
  if (kind === 'team') {
    return options.teams.length === 0 || workspace?.kind === 'team';
  }
  if (kind === 'league') {
    const heldIds = options.leagueGroups.flatMap((group) => group.leagues.map((league) => league.id));
    if (heldIds.length === 0) return true;
    if (workspace?.kind !== 'league') return false;
    return !page.leagueId || !heldIds.includes(page.leagueId) || workspace.league.id === page.leagueId;
  }
  if (kind === 'organization') {
    const slug = organizationSlugForPath(page.pathname);
    if (!slug) return true;
    if (workspace?.kind === 'organization' && workspace.organization.slug === slug) return true;
    if (workspace?.kind === 'league' && workspace.automaticOrganization?.slug === slug) return true;
    return !options.organizations.some((org) => org.slug === slug);
  }
  return true;
}
