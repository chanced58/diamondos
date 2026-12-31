import type { JSX } from 'react';
import { redirect } from 'next/navigation';
import { cookies, headers } from 'next/headers';
import { createClient } from '@/lib/supabase/stateless-client';
import { createServerClient } from '@/lib/supabase/server';
import {
  getTeamsForUser,
  getLeagueSeatsForUser,
  getLeaguesForOrganization,
  getOrganizationsForUser,
} from '@baseball/database';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Suspense, type ReactNode } from 'react';
import { Sidebar } from '@/components/layout/Sidebar';
import { ensureChannelMembership, healMissingTeamMembership } from '@/lib/membership-self-heal';
import { resolveActiveTeam, type ActiveTeam } from '@/lib/active-team';
import { sidebarRoleLabel } from '@/lib/active-team-choice';
import { getActiveLeague } from '@/lib/active-league';
import { readActiveLeagueId } from '@/lib/league-admin/active-league-cookie';
import { LEAGUE_ID_HEADER, PATHNAME_HEADER } from '@/lib/request-path';
import { shouldRedirectToSetup } from '@/lib/league-admin/resolve-admin-league';
import { ACTIVE_WORKSPACE_COOKIE, parseWorkspaceCookie } from '@/lib/workspace/workspace-cookie';
import {
  contextKindForPath,
  isAdminOnlyLeaguePath,
  organizationSlugForPath,
} from '@/lib/workspace/workspace-paths';
import {
  buildWorkspaceOptions,
  resolveWorkspace,
  workspaceCount,
  type WorkspaceOrganization,
  type WorkspaceTeam,
} from '@/lib/workspace/resolve-workspace';
import { buildSidebarMenu } from '@/lib/workspace/sidebar-menu';
import { TeamAlertNotice } from '@/components/layout/TeamAlertNotice';
import { Feature, isCoachRole } from '@baseball/shared';
import { loadLeagueFeatures, getTeamFeatures } from '@/lib/features/effective-features';
import { tournamentTeamIds } from '@/lib/tournaments/tournament-access';
import { isBillingPageOpen } from '@/lib/billing/billing-gate';
import { getTrainingProgress, hasCoachingRole } from '@/lib/training/get-progress';
import { readPlayerProStates } from '@/lib/player-pro-status';
import { listEditableChildProfiles, type EditableChildProfile } from '@/lib/player-profile-access';

function toWorkspaceTeam(team: ActiveTeam): WorkspaceTeam {
  return { id: team.id, name: team.name, subtitle: team.organization ?? null, logoUrl: team.logo_url ?? null };
}

/** Whether the league schedules its own games; false (logged) when the read fails. */
async function readSchedulesGames(db: SupabaseClient, leagueId: string, userId: string): Promise<boolean> {
  const { data, error } = await db.from('leagues').select('schedules_games').eq('id', leagueId).maybeSingle();
  if (error) {
    console.error(`[app-layout] schedules_games lookup failed user=${userId} league=${leagueId}:`, error.message);
    return false;
  }
  return data?.schedules_games === true;
}

export default async function AppLayout({ children }: { children: ReactNode }): Promise<JSX.Element> {
  const supabase = createServerClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) {
    redirect('/login');
  }

  const teams = await getTeamsForUser(supabase, user.id);
  let activeTeam: ActiveTeam | undefined = teams?.[0]?.teams ?? undefined;

  // Create a single service-role client (guarded — won't crash if key is missing)
  let isPlatformAdmin = false;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const db = serviceRoleKey
    ? createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, serviceRoleKey)
    : null;

  // Check if user is platform admin
  if (db) {
    try {
      const { data: adminProfile } = await db
        .from('user_profiles')
        .select('is_platform_admin')
        .eq('id', user.id)
        .maybeSingle();
      isPlatformAdmin = adminProfile?.is_platform_admin === true;
    } catch {
      // Fall back to non-admin if query fails
    }
  }

  // My Profile shows for a user with a recruiting profile, and for a Player
  // Pro user without one yet (a rostered player covered by their team's,
  // league's or organization's plan), who creates it there.
  let showMyProfile = false;
  if (db) {
    try {
      const { data: pp } = await db
        .from('player_profiles')
        .select('user_id')
        .eq('user_id', user.id)
        .maybeSingle();
      showMyProfile =
        !!pp || (!isPlatformAdmin && (await readPlayerProStates(db, [user.id])).get(user.id)?.isPro === true);
    } catch {
      // Non-fatal
    }
  }

  // A linked parent gets a "Recruiting: <name>" item per child with a login whose page they may edit.
  let childProfiles: EditableChildProfile[] = [];
  if (db && !isPlatformAdmin) {
    try {
      childProfiles = await listEditableChildProfiles(db, user.id);
    } catch (err) {
      console.error(`[app-layout] child recruiting profiles lookup failed user=${user.id}:`, err);
    }
  }

  // Self-healing (see lib/membership-self-heal.ts): a NON-admin user with no
  // team_members row gets one back from the team they created or an invite
  // they hold. Platform admins don't need team_members rows —
  // they access teams via the admin panel cookie. A self-signup player has
  // neither, so healing finds nothing for them.
  if (!activeTeam && !isPlatformAdmin && db) {
    activeTeam = await healMissingTeamMembership(db, user);
  }

  if (activeTeam && db) {
    await ensureChannelMembership(db, user.id, [activeTeam.id]);
  }

  // League staff detection: the user's league seats (with or without a team).
  // Used for the setup redirect and for providing league context to the sidebar.
  let staffSeats: Awaited<ReturnType<typeof getLeagueSeatsForUser>> = [];
  if (!isPlatformAdmin && db) {
    try {
      staffSeats = await getLeagueSeatsForUser(db, user.id);
    } catch (err) {
      // Non-fatal — fall through to normal flow
      console.error(`[app-layout] league seats lookup failed user=${user.id}:`, err);
    }
  }

  // Redirect to setup wizard if a sole league hasn't completed setup — not
  // from the wizard itself (the middleware forwards the path), or it loops.
  // Note: redirect() must be OUTSIDE try/catch — it throws a NEXT_REDIRECT error.
  const currentPath = headers().get(PATHNAME_HEADER);
  const setupRedirect = shouldRedirectToSetup({
    hasActiveTeam: !!activeTeam,
    seats: staffSeats,
    currentPath,
  });
  if (setupRedirect) {
    redirect(setupRedirect);
  }

  // The team whose branding and links the sidebar shows: the active-team-id
  // cookie (set by middleware when visiting /teams/[id]/*) picks among the
  // user's own teams, and only a platform admin may enter another team
  // through it (`resolveActiveTeam`). A healed membership was written above,
  // so this re-read sees it.
  const resolvedTeam = await resolveActiveTeam(supabase, user.id, { isPlatformAdmin });
  activeTeam = resolvedTeam?.team ?? activeTeam;
  const activeTeamRole = resolvedTeam ? resolvedTeam.role : null;

  // The organizations the user admins. Non-fatal: a failed read leaves them out.
  let organizations: WorkspaceOrganization[] = [];
  if (!isPlatformAdmin && db) {
    try {
      organizations = (await getOrganizationsForUser(db, user.id)).map((org) => ({
        id: org.id,
        name: org.name,
        slug: org.slug,
        logoUrl: org.logo_url,
        autoCreated: org.auto_created,
      }));
    } catch (err) {
      console.error(`[app-layout] organizations lookup failed user=${user.id}:`, err);
    }
  }

  // The workspace the sidebar shows: the page's own team, league or
  // organization, else the remembered one (see resolveWorkspace). A healed or
  // entered team is not among `teams`, so it is added to the choices.
  const teamLeague = activeTeam ? await getActiveLeague(activeTeam.id) : null;
  const memberTeams = (teams ?? []).flatMap((membership) =>
    membership.teams ? [toWorkspaceTeam(membership.teams)] : [],
  );
  const activeWorkspaceTeam = activeTeam ? toWorkspaceTeam(activeTeam) : null;
  const workspaceTeams =
    activeWorkspaceTeam && !memberTeams.some((team) => team.id === activeWorkspaceTeam.id)
      ? [...memberTeams, activeWorkspaceTeam]
      : memberTeams;
  const workspace = resolveWorkspace({
    pathKind: currentPath ? contextKindForPath(currentPath, { isPlatformAdmin }) : null,
    pathOrganizationSlug: currentPath ? organizationSlugForPath(currentPath) : null,
    requestedLeagueId: headers().get(LEAGUE_ID_HEADER),
    adminOnlyLeaguePage: currentPath ? isAdminOnlyLeaguePath(currentPath) : false,
    remembered: parseWorkspaceCookie(cookies().get(ACTIVE_WORKSPACE_COOKIE)?.value),
    rememberedLeagueId: readActiveLeagueId(),
    activeTeam: activeWorkspaceTeam,
    activeTeamLeagueId: teamLeague?.id ?? null,
    seats: staffSeats,
    organizations,
  });
  const workspaceOptions = buildWorkspaceOptions(workspaceTeams, staffSeats, organizations);
  const shownSeat = workspace?.kind === 'league' ? workspace.league : null;

  // The plan of the league the menu is about: the shown league in a league
  // workspace, else the team's league. Admin items follow the seat's role.
  const menuLeagueId = shownSeat?.id ?? teamLeague?.id ?? null;
  const teamFeatures = activeTeam ? [...(await getTeamFeatures(activeTeam.id))] : undefined;
  // Tournaments shows when any of the user's teams has them, so the other
  // teams are read only when the active one doesn't.
  let showTournaments = isPlatformAdmin || teamFeatures?.includes(Feature.TOURNAMENTS) === true;
  if (!showTournaments && db) {
    const otherTeamIds = workspaceTeams.map((team) => team.id).filter((id) => id !== activeTeam?.id);
    showTournaments = (await tournamentTeamIds(db, otherTeamIds)).size > 0;
  }
  const leagueFeatures = menuLeagueId && db ? [...(await loadLeagueFeatures(db, menuLeagueId))] : undefined;
  const leagueSchedulesGames =
    shownSeat?.role === 'league_admin' && db ? await readSchedulesGames(db, shownSeat.id, user.id) : false;

  // The organization menu lists the organization's leagues. Non-fatal.
  let organizationLeagues: Array<{ id: string; name: string }> = [];
  if (workspace?.kind === 'organization' && db) {
    const organizationId = workspace.organization.id;
    try {
      organizationLeagues = (await getLeaguesForOrganization(db, organizationId)).map((league) => ({
        id: league.id,
        name: league.name,
      }));
    } catch (err) {
      console.error(
        `[app-layout] organization leagues lookup failed user=${user.id} org=${organizationId}:`,
        err,
      );
    }
  }

  // Training entry-point gating + Certified badge state
  const [showTraining, trainingProgress] = await Promise.all([
    hasCoachingRole(user.id),
    getTrainingProgress(user.id),
  ]);

  // Pull display name for the sidebar footer
  let userName: string | undefined;
  let userInitials: string | undefined;
  if (db) {
    try {
      const { data: profile } = await db
        .from('user_profiles')
        .select('first_name, last_name')
        .eq('id', user.id)
        .maybeSingle();
      if (profile?.first_name || profile?.last_name) {
        userName = [profile?.first_name, profile?.last_name].filter(Boolean).join(' ');
        userInitials = [profile?.first_name?.[0], profile?.last_name?.[0]]
          .filter(Boolean)
          .join('')
          .toUpperCase();
      }
    } catch {
      // Non-fatal
    }
  }
  if (!userName && user.email) userName = user.email.split('@')[0];
  if (!userInitials && userName) userInitials = userName.slice(0, 2).toUpperCase();

  const userRole = sidebarRoleLabel({
    teamRole: activeTeamRole,
    isPlatformAdmin,
    isOrganizationAdmin: organizations.length > 0,
    leagueRole:
      (shownSeat ?? staffSeats.find((seat) => seat.id === teamLeague?.id))?.role ?? staffSeats[0]?.role ?? null,
  });

  const menu = buildSidebarMenu({
    workspace,
    hasTeam: !!activeTeam,
    coachesAnyTeam: (teams ?? []).some((membership) => isCoachRole(membership.role)),
    coachesActiveTeam: activeTeamRole !== null && isCoachRole(activeTeamRole),
    teamId: activeTeam?.id ?? null,
    teamLeague: teamLeague ? { id: teamLeague.id, name: teamLeague.name, slug: teamLeague.slug } : null,
    teamFeatures,
    leagueFeatures,
    leagueSchedulesGames,
    organizationLeagues,
    heldLeagueIds: staffSeats.map((seat) => seat.id),
    isPlatformAdmin,
    showTraining,
    isCertified: trainingProgress.isCertified,
    hasPlayerProfile: showMyProfile,
    childProfiles,
    showBilling: isBillingPageOpen(),
    showTournaments,
    singleWorkspace: workspaceCount(workspaceOptions) < 2,
  });
  const automaticOrganizations = organizations
    .filter((org) => org.autoCreated)
    .map((org) => ({ id: org.id, slug: org.slug }));

  return (
    <div className="app">
      <Sidebar
        teamName={activeTeam?.name}
        teamId={activeTeam?.id}
        primaryColor={activeTeam?.primary_color ?? undefined}
        secondaryColor={activeTeam?.secondary_color ?? undefined}
        isPlatformAdmin={isPlatformAdmin}
        workspace={workspace}
        workspaceOptions={workspaceOptions}
        menu={menu}
        automaticOrganizations={automaticOrganizations}
        userName={userName}
        userRole={userRole}
        userInitials={userInitials}
        isCertified={trainingProgress.isCertified}
      />
      <main className="main">
        <Suspense fallback={null}>
          <TeamAlertNotice />
        </Suspense>
        {children}
      </main>
    </div>
  );
}
