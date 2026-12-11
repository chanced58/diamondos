import type { Workspace, WorkspaceOptions } from './resolve-workspace';
import { contextKindForPath, organizationSlugForPath } from './workspace-paths';

export interface WorkspacePage {
  pathname: string;
  /** The page's `leagueId` query parameter. */
  leagueId: string | null;
  isPlatformAdmin: boolean;
  /**
   * The automatic (one-league) organizations the user admins. The options
   * leave them out, but their pages resolve to their league's workspace.
   */
  automaticOrganizations: Array<{ id: string; slug: string }>;
}

function heldLeagues(options: WorkspaceOptions): WorkspaceOptions['leagueGroups'][number]['leagues'] {
  return options.leagueGroups.flatMap((group) => group.leagues);
}

/** The team id of a `/teams/<id>/…` path, else null. */
function teamIdForPath(pathname: string): string | null {
  const [first, second] = pathname.split('/').filter(Boolean);
  if (first !== 'teams' || !second) return null;
  try {
    return decodeURIComponent(second);
  } catch {
    return second;
  }
}

function matchesTeamPage(workspace: Workspace | null, options: WorkspaceOptions, page: WorkspacePage): boolean {
  if (options.teams.length === 0) return true;
  if (workspace?.kind !== 'team') return false;
  // /teams/<id>/* makes that team active (the middleware's active-team-id).
  const teamId = teamIdForPath(page.pathname);
  return !teamId || !options.teams.some((team) => team.id === teamId) || workspace.team.id === teamId;
}

function matchesLeaguePage(workspace: Workspace | null, options: WorkspaceOptions, page: WorkspacePage): boolean {
  const heldIds = heldLeagues(options).map((league) => league.id);
  if (heldIds.length === 0) return true;
  if (workspace?.kind !== 'league') return false;
  return !page.leagueId || !heldIds.includes(page.leagueId) || workspace.league.id === page.leagueId;
}

function matchesOrganizationPage(
  workspace: Workspace | null,
  options: WorkspaceOptions,
  page: WorkspacePage,
): boolean {
  const slug = organizationSlugForPath(page.pathname);
  if (!slug) return true;
  const automatic = page.automaticOrganizations.find((org) => org.slug === slug);
  if (automatic) {
    // Resolved to the league of that organization the user holds a seat in.
    if (!heldLeagues(options).some((league) => league.organization_id === automatic.id)) return true;
    return workspace?.kind === 'league' && workspace.league.organization_id === automatic.id;
  }
  if (workspace?.kind === 'organization' && workspace.organization.slug === slug) return true;
  return !options.organizations.some((org) => org.slug === slug);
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
  if (kind === 'team') return matchesTeamPage(workspace, options, page);
  if (kind === 'league') return matchesLeaguePage(workspace, options, page);
  if (kind === 'organization') return matchesOrganizationPage(workspace, options, page);
  return true;
}
