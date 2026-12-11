import type { LeagueSeat } from '@baseball/database';
import { pickAdminSeat, pickLeagueSeat } from '@/lib/league-admin/resolve-admin-league';
import type { RememberedWorkspace } from './workspace-cookie';
import type { WorkspaceKind } from './workspace-paths';

export interface WorkspaceTeam {
  id: string;
  name: string;
  subtitle: string | null;
  logoUrl: string | null;
}

export interface WorkspaceOrganization {
  id: string;
  name: string;
  slug: string;
  logoUrl: string | null;
  autoCreated: boolean;
}

export type Workspace =
  | { kind: 'team'; team: WorkspaceTeam }
  | { kind: 'league'; league: LeagueSeat; automaticOrganization: WorkspaceOrganization | null }
  | { kind: 'organization'; organization: WorkspaceOrganization };

export interface WorkspaceOptions {
  teams: WorkspaceTeam[];
  organizations: WorkspaceOrganization[];
  leagueGroups: Array<{ label: string; leagues: LeagueSeat[] }>;
}

export interface ResolveWorkspaceInput {
  pathKind: WorkspaceKind | null;
  pathOrganizationSlug: string | null;
  requestedLeagueId: string | null;
  adminOnlyLeaguePage: boolean;
  remembered: RememberedWorkspace | null;
  rememberedLeagueId: string | null;
  activeTeam: WorkspaceTeam | null;
  activeTeamLeagueId: string | null;
  seats: LeagueSeat[];
  organizations: WorkspaceOrganization[];
}

const OTHER_LEAGUES_LABEL = 'Other leagues';

function leagueWorkspace(seat: LeagueSeat, organizations: WorkspaceOrganization[]): Workspace {
  const automaticOrganization =
    organizations.find((org) => org.autoCreated && org.id === seat.organization_id) ?? null;
  return { kind: 'league', league: seat, automaticOrganization };
}

/** An organization workspace, or its one league's when the organization is automatic. */
function organizationWorkspace(
  org: WorkspaceOrganization,
  seats: LeagueSeat[],
  organizations: WorkspaceOrganization[],
): Workspace | null {
  if (!org.autoCreated) return { kind: 'organization', organization: org };
  const seat = seats.find((candidate) => candidate.organization_id === org.id);
  return seat ? leagueWorkspace(seat, organizations) : null;
}

function resolveFromPath(input: ResolveWorkspaceInput): Workspace | null {
  const { pathKind, seats, organizations } = input;
  if (pathKind === 'organization' && input.pathOrganizationSlug) {
    const org = organizations.find((o) => o.slug === input.pathOrganizationSlug);
    return org ? organizationWorkspace(org, seats, organizations) : null;
  }
  if (pathKind === 'league' && seats.length > 0) {
    const pick = input.adminOnlyLeaguePage ? pickAdminSeat : pickLeagueSeat;
    const seat = pick(seats, {
      requestedLeagueId: input.requestedLeagueId,
      rememberedLeagueId: input.rememberedLeagueId,
      activeTeamLeagueId: input.activeTeamLeagueId,
    });
    return seat ? leagueWorkspace(seat, organizations) : null;
  }
  if (pathKind === 'team' && input.activeTeam) {
    return { kind: 'team', team: input.activeTeam };
  }
  return null;
}

function resolveRemembered(input: ResolveWorkspaceInput): Workspace | null {
  const { remembered, seats, organizations } = input;
  if (!remembered) return null;
  if (remembered.kind === 'team') {
    return input.activeTeam ? { kind: 'team', team: input.activeTeam } : null;
  }
  if (remembered.kind === 'league') {
    const seat = pickLeagueSeat(seats, {
      rememberedLeagueId: input.rememberedLeagueId,
      activeTeamLeagueId: input.activeTeamLeagueId,
    });
    return seats.length > 0 && seat ? leagueWorkspace(seat, organizations) : null;
  }
  const org = organizations.find((o) => o.slug === remembered.slug);
  return org ? organizationWorkspace(org, seats, organizations) : null;
}

/**
 * Pure: the workspace the sidebar shows. The page's own kind first, then the
 * remembered workspace, the active team, the user's league seat, and finally
 * an organization they admin. Null when the user holds none of them.
 */
export function resolveWorkspace(input: ResolveWorkspaceInput): Workspace | null {
  const fromPath = resolveFromPath(input);
  if (fromPath) return fromPath;

  const fromRemembered = resolveRemembered(input);
  if (fromRemembered) return fromRemembered;

  if (input.activeTeam) return { kind: 'team', team: input.activeTeam };

  const seat = pickLeagueSeat(input.seats, {
    rememberedLeagueId: input.rememberedLeagueId,
    activeTeamLeagueId: input.activeTeamLeagueId,
  });
  if (seat) return leagueWorkspace(seat, input.organizations);

  const realOrganization = input.organizations.find((org) => !org.autoCreated);
  if (realOrganization) return { kind: 'organization', organization: realOrganization };

  for (const org of input.organizations) {
    const resolved = organizationWorkspace(org, input.seats, input.organizations);
    if (resolved) return resolved;
  }
  return null;
}

function byNameThenId<T extends { name: string; id: string }>(a: T, b: T): number {
  return a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
}

export function buildWorkspaceOptions(
  teams: WorkspaceTeam[],
  seats: LeagueSeat[],
  organizations: WorkspaceOrganization[],
): WorkspaceOptions {
  const groups = new Map<string, LeagueSeat[]>();
  for (const seat of seats) {
    const label = seat.organization_name ?? OTHER_LEAGUES_LABEL;
    groups.set(label, [...(groups.get(label) ?? []), seat]);
  }
  const leagueGroups = [...groups.entries()]
    .map(([label, leagues]) => ({ label, leagues: [...leagues].sort(byNameThenId) }))
    .sort((a, b) => {
      if (a.label === OTHER_LEAGUES_LABEL) return b.label === OTHER_LEAGUES_LABEL ? 0 : 1;
      if (b.label === OTHER_LEAGUES_LABEL) return -1;
      return a.label.localeCompare(b.label);
    });
  return {
    teams: [...teams].sort(byNameThenId),
    organizations: organizations.filter((org) => !org.autoCreated).sort(byNameThenId),
    leagueGroups,
  };
}

export function workspaceCount(options: WorkspaceOptions): number {
  const leagues = options.leagueGroups.reduce((sum, group) => sum + group.leagues.length, 0);
  return options.teams.length + options.organizations.length + leagues;
}

export function workspaceKey(workspace: Workspace): string {
  switch (workspace.kind) {
    case 'team':
      return `team:${workspace.team.id}`;
    case 'league':
      return `league:${workspace.league.id}`;
    case 'organization':
      return `organization:${workspace.organization.id}`;
  }
}
