import type { JSX } from 'react';
import { redirect } from 'next/navigation';
import { headers } from 'next/headers';
import { createClient } from '@supabase/supabase-js';
import { createServerClient } from '@/lib/supabase/server';
import { getTeamsForUser, getLeagueSeatsForUser, getOrganizationsForUser } from '@baseball/database';
import type { ReactNode } from 'react';
import { Sidebar } from '@/components/layout/Sidebar';
import { ensureChannelMembership, healMissingTeamMembership } from '@/lib/membership-self-heal';
import { resolveActiveTeam, type ActiveTeam } from '@/lib/active-team';
import { sidebarRoleLabel } from '@/lib/active-team-choice';
import { getActiveLeague } from '@/lib/active-league';
import { getLeagueAccess } from '@/lib/league-access';
import { readActiveLeagueId } from '@/lib/league-admin/active-league-cookie';
import { PATHNAME_HEADER } from '@/lib/request-path';
import { pickSidebarLeague, shouldRedirectToSetup } from '@/lib/league-admin/resolve-admin-league';
import { loadLeagueFeatures, getTeamFeatures } from '@/lib/features/effective-features';
import { getTeamTier } from '@/lib/team-tier';
import { getTrainingProgress, hasCoachingRole } from '@/lib/training/get-progress';
import { readPlayerProStates } from '@/lib/player-pro-status';
import { listEditableChildProfiles, type EditableChildProfile } from '@/lib/player-profile-access';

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
  const setupRedirect = shouldRedirectToSetup({
    hasActiveTeam: !!activeTeam,
    seats: staffSeats,
    currentPath: headers().get(PATHNAME_HEADER),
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

  // The sidebar's league — one choice that the links, plan, access and the
  // switcher all follow: the remembered seat (the switcher's cookie), else the
  // active team's league, else the first seat. A seat not set up yet stays
  // picked; League Admin sends it to the wizard.
  const teamLeague = activeTeam ? await getActiveLeague(activeTeam.id) : null;
  const subscriptionTier = activeTeam ? await getTeamTier(activeTeam.id) : null;
  const league = pickSidebarLeague({
    seats: staffSeats,
    rememberedLeagueId: readActiveLeagueId(),
    teamLeague,
  });

  // The shown league's plan, the leagues the user can switch between, and
  // their organizations. Each read is non-fatal.
  const teamFeatures = activeTeam ? [...(await getTeamFeatures(activeTeam.id))] : undefined;
  const leagueFeatures = league && db ? [...(await loadLeagueFeatures(db, league.id))] : undefined;
  const leagueOptions = staffSeats.map((seat) => ({
    id: seat.id,
    name: seat.name,
    organizationName: seat.organization_name,
  }));
  let organizations: Array<{ name: string; slug: string }> = [];
  if (!isPlatformAdmin && db) {
    try {
      organizations = (await getOrganizationsForUser(db, user.id)).map((org) => ({
        name: org.name,
        slug: org.slug,
      }));
    } catch (err) {
      console.error(`[app-layout] organizations lookup failed user=${user.id}:`, err);
    }
  }

  // Check if user is a league admin (for sidebar nav)
  const leagueAccess = league ? await getLeagueAccess(league.id, user.id) : null;

  const leagueSchedulesGames =
    leagueAccess?.isLeagueAdmin && league && db
      ? (
          await db.from('leagues').select('schedules_games').eq('id', league.id).maybeSingle()
        ).data?.schedules_games === true
      : false;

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
    leagueRole: staffSeats.find((seat) => seat.id === league?.id)?.role ?? staffSeats[0]?.role ?? null,
  });

  return (
    <div className="app">
      <Sidebar
        teamName={activeTeam?.name}
        teamOrg={activeTeam?.organization ?? undefined}
        teamId={activeTeam?.id}
        logoUrl={activeTeam?.logo_url ?? undefined}
        primaryColor={activeTeam?.primary_color ?? undefined}
        secondaryColor={activeTeam?.secondary_color ?? undefined}
        isPlatformAdmin={isPlatformAdmin}
        leagueId={league?.id}
        leagueName={league?.name}
        leagueSlug={league?.slug ?? undefined}
        subscriptionTier={subscriptionTier ?? undefined}
        teamFeatures={teamFeatures}
        leagueFeatures={leagueFeatures}
        leagueOptions={leagueOptions}
        organizations={organizations}
        hasPlayerProfile={showMyProfile}
        childProfiles={childProfiles}
        isLeagueAdmin={leagueAccess?.isLeagueAdmin ?? false}
        leagueSchedulesGames={leagueSchedulesGames}
        userName={userName}
        userRole={userRole}
        userInitials={userInitials}
        showTraining={showTraining}
        isCertified={trainingProgress.isCertified}
      />
      <main className="main">
        {children}
      </main>
    </div>
  );
}
