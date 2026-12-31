import { Feature } from '@baseball/shared';
import { canShowLeagueNav } from '@/lib/league-tier';
import type { Workspace } from './resolve-workspace';

export type MenuIcon = 'dash' | 'sched' | 'prac' | 'stats' | 'msg' | 'admin' | 'team' | 'plus' | 'gear';

export type MenuItem =
  | {
      type: 'link';
      href: string;
      label: string;
      icon: MenuIcon;
      external?: boolean;
      badge?: string;
      /** A page under the link before it, drawn indented. */
      nested?: boolean;
    }
  | { type: 'switch'; key: string; label: string; icon: MenuIcon; target: { kind: 'league'; id: string } }
  | { type: 'heading'; label: string }
  | { type: 'divider' };

export interface SidebarMenuInput {
  workspace: Workspace | null;
  /** The user has an active team (member or entered). */
  hasTeam: boolean;
  /**
   * The user is a head coach, assistant coach or athletic director on any of
   * their teams (the Admin page lists those teams), not only the active one.
   */
  coachesAnyTeam: boolean;
  /**
   * The user is a head coach, assistant coach or athletic director on the
   * active team, so Admin opens that team's Team Admin page directly.
   */
  coachesActiveTeam: boolean;
  teamId: string | null;
  /** The active team's league. */
  teamLeague: { id: string; name: string; slug: string | null } | null;
  teamFeatures: Feature[] | undefined;
  /** The shown league's features in league context, else the team league's. */
  leagueFeatures: Feature[] | undefined;
  leagueSchedulesGames: boolean;
  /** Organization context only: the organization's leagues. */
  organizationLeagues: Array<{ id: string; name: string }>;
  /**
   * The leagues the user holds a seat in. The organization menu lists only
   * these, since switching to any other league is refused.
   */
  heldLeagueIds: string[];
  isPlatformAdmin: boolean;
  showTraining: boolean;
  isCertified: boolean;
  hasPlayerProfile: boolean;
  childProfiles: Array<{ userId: string; firstName: string }>;
  /** The Billing page is open (`isBillingPageOpen`), so the organization menu links it. */
  showBilling: boolean;
  /** Any of the user's teams has tournaments on its plan, whichever is active, or they are a platform admin. */
  showTournaments: boolean;
  /**
   * The user has fewer than two workspaces (no selector). In a team
   * workspace, or with none, they keep today's single list.
   */
  singleWorkspace: boolean;
}

function link(
  href: string,
  label: string,
  icon: MenuIcon,
  extra: { external?: boolean; badge?: string; nested?: boolean } = {},
): MenuItem {
  return { type: 'link', href, label, icon, ...extra };
}

/** Items today's single list puts inside the team items. */
interface TeamMenuInserts {
  afterStats: MenuItem[];
  beforeAdmin: MenuItem[];
}

const NO_INSERTS: TeamMenuInserts = { afterStats: [], beforeAdmin: [] };

function teamMenu(input: SidebarMenuInput, inserts: TeamMenuInserts = NO_INSERTS): MenuItem[] {
  const { teamId, teamLeague, teamFeatures, leagueFeatures } = input;
  const canLeague = canShowLeagueNav(
    teamFeatures ? new Set(teamFeatures) : undefined,
    leagueFeatures ? new Set(leagueFeatures) : undefined,
  );
  const showLeague = teamLeague !== null && canLeague;
  return [
    link('/dashboard', 'Dashboard', 'dash'),
    link('/games', 'Schedule', 'sched'),
    ...(teamFeatures?.includes(Feature.PRACTICE_PLANNING) ? [link('/practices', 'Practices', 'prac')] : []),
    link('/compliance', 'Stats', 'stats'),
    ...(teamFeatures?.includes(Feature.PLAYER_DEVELOPMENT) ? [link('/goals', 'Goals & notes', 'team')] : []),
    ...inserts.afterStats,
    link('/messages', 'Messages', 'msg'),
    ...tournamentItems(input),
    link(teamId ? `/teams/${teamId}/roster` : '/teams', 'Roster', 'team'),
    // /league is the team's league page; it sends a user with no team away.
    ...(showLeague && teamId ? [link('/league', teamLeague.name || 'League', 'admin')] : []),
    ...(showLeague && teamLeague.slug
      ? [link(`/l/${teamLeague.slug}`, 'League Home', 'stats', { external: true })]
      : []),
    ...inserts.beforeAdmin,
    ...(showsTeamAdmin(input) ? [link(teamAdminHref(input), 'Admin', 'gear')] : []),
    // Platform admins get Platform Admin instead of Admin; this keeps the
    // shown team's settings one click away.
    ...(input.isPlatformAdmin && teamId ? [link(`/teams/${teamId}/admin`, 'Team Admin', 'gear')] : []),
  ];
}

/**
 * The active team's Team Admin page when the user coaches it; otherwise the
 * Admin page, which lists the teams they coach or offers to create one.
 */
function teamAdminHref(input: SidebarMenuInput): string {
  return input.teamId && input.coachesActiveTeam ? `/teams/${input.teamId}/admin` : '/admin';
}

/**
 * The team menu's Admin item: coaching staff of any team (the Admin page
 * lists their teams), or a user with no team, who creates one there. Players,
 * parents and other members have nothing on that page. Platform admins get
 * Platform Admin instead.
 */
function showsTeamAdmin(input: SidebarMenuInput): boolean {
  if (input.isPlatformAdmin) return false;
  return !input.hasTeam || input.coachesAnyTeam;
}

function leagueMenu(
  input: SidebarMenuInput,
  workspace: Extract<Workspace, { kind: 'league' }>,
): MenuItem[] {
  const { league, automaticOrganization } = workspace;
  // Only the shown league's plan: a paid team in another league unlocks nothing here.
  const canLeague = input.leagueFeatures?.includes(Feature.LEAGUE_MANAGEMENT) === true;
  const isAdmin = league.role === 'league_admin';
  const at = (path: string): string => `${path}?leagueId=${league.id}`;
  return [
    link(at('/league/admin'), 'League Admin', 'admin'),
    link(at('/league/admin/players'), 'League Players', 'team'),
    ...(isAdmin && canLeague && input.leagueSchedulesGames
      ? [
          link(at('/league/admin/games'), 'League Games', 'admin'),
          link(at('/league/admin/fields'), 'Fields', 'admin'),
          link(at('/league/admin/schedule'), 'Schedule Builder', 'admin'),
        ]
      : []),
    ...(isAdmin && canLeague ? [link(at('/league/admin/announcements'), 'Announcements & sponsors', 'msg')] : []),
    ...(isAdmin ? [link(at('/league/admin/awards'), 'Awards', 'stats')] : []),
    ...(isAdmin ? [link(at('/league/admin/registration'), 'Registration', 'team')] : []),
    ...(isAdmin && canLeague ? [link(at('/league/admin/import'), 'Import Data', 'plus')] : []),
    ...(canLeague && league.slug
      ? [link(`/l/${league.slug}`, 'League Home', 'stats', { external: true })]
      : []),
    ...(automaticOrganization
      ? [link(`/organization/${automaticOrganization.slug}`, 'Organization', 'admin')]
      : []),
  ];
}

const LEAGUES_HEADING: MenuItem = { type: 'heading', label: 'Leagues' };

function organizationMenu(
  input: SidebarMenuInput,
  workspace: Extract<Workspace, { kind: 'organization' }>,
): MenuItem[] {
  const slug = workspace.organization.slug;
  const held = new Set(input.heldLeagueIds);
  const leagues = input.organizationLeagues.filter((league) => held.has(league.id));
  return [
    link(`/organization/${slug}`, 'Overview', 'dash'),
    link(`/organization/${slug}/home`, 'Home page', 'stats'),
    link(`/organization/${slug}/home/announcements`, 'Announcements & sponsors', 'msg', { nested: true }),
    link(`/organization/${slug}/registration`, 'Registration', 'team'),
    ...(input.showBilling ? [link(`/organization/${slug}/billing`, 'Billing', 'admin')] : []),
    link(`/o/${slug}`, 'Public page', 'stats', { external: true }),
    ...(leagues.length > 0 ? [LEAGUES_HEADING] : []),
    ...leagues.map(
      (league): MenuItem => ({
        type: 'switch',
        key: `league:${league.id}`,
        label: league.name,
        icon: 'admin',
        target: { kind: 'league', id: league.id },
      }),
    ),
  ];
}

/** What a user with no team still reaches from a league or organization menu. */
function teamlessExtras(input: SidebarMenuInput): MenuItem[] {
  if (input.hasTeam) return [];
  return [
    link('/messages', 'Messages', 'msg'),
    ...tournamentItems(input),
    ...(input.isPlatformAdmin ? [] : [link('/admin', 'Admin', 'gear')]),
  ];
}

function tournamentItems(input: SidebarMenuInput): MenuItem[] {
  return input.showTournaments ? [link('/tournaments', 'Tournaments', 'admin')] : [];
}

function trainingItems(input: SidebarMenuInput): MenuItem[] {
  return input.showTraining
    ? [link('/training', 'Training', 'dash', input.isCertified ? {} : { badge: '!' })]
    : [];
}

function profileItems(input: SidebarMenuInput): MenuItem[] {
  return [
    ...(input.hasPlayerProfile ? [link('/players/me', 'My Profile', 'team')] : []),
    ...input.childProfiles.map((child) =>
      link(`/players/profile/${child.userId}`, `Recruiting: ${child.firstName}`, 'team'),
    ),
  ];
}

const APPEARANCE = link('/settings/appearance', 'Appearance', 'gear');
const PASSWORD = link('/settings/password', 'Password', 'gear');
const PLATFORM_ADMIN = link('/admin', 'Platform Admin', 'gear');
const DIVIDER: MenuItem = { type: 'divider' };

function alwaysMenu(input: SidebarMenuInput): MenuItem[] {
  return [
    ...trainingItems(input),
    ...profileItems(input),
    ...(input.isPlatformAdmin ? [PLATFORM_ADMIN] : []),
    APPEARANCE,
    PASSWORD,
  ];
}

/**
 * Today's sidebar, one list: Training after Stats, the profile items before
 * Admin, and a divider only before Platform Admin.
 */
function singleTeamMenu(input: SidebarMenuInput): MenuItem[] {
  return [
    ...teamMenu(input, { afterStats: trainingItems(input), beforeAdmin: profileItems(input) }),
    ...(input.isPlatformAdmin ? [DIVIDER, PLATFORM_ADMIN] : []),
    APPEARANCE,
    PASSWORD,
  ];
}

export function buildSidebarMenu(input: SidebarMenuInput): { context: MenuItem[]; always: MenuItem[] } {
  const { workspace } = input;
  let context: MenuItem[];
  if (workspace?.kind === 'league') {
    context = [...leagueMenu(input, workspace), ...teamlessExtras(input)];
  } else if (workspace?.kind === 'organization') {
    context = [...organizationMenu(input, workspace), ...teamlessExtras(input)];
  } else if (input.singleWorkspace) {
    return { context: singleTeamMenu(input), always: [] };
  } else {
    context = teamMenu(input);
  }
  return { context, always: alwaysMenu(input) };
}
