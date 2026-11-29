import type { JSX } from 'react';
import { redirect } from 'next/navigation';
import { cookies, headers } from 'next/headers';
import { createClient } from '@supabase/supabase-js';
import { createServerClient } from '@/lib/supabase/server';
import { getTeamsForUser, getLeagueSeatsForUser, getOrganizationsForUser } from '@baseball/database';
import type { TeamSummary } from '@baseball/database';
import type { ReactNode } from 'react';
import { Sidebar } from '@/components/layout/Sidebar';
import { ensureChannelMembership, healMissingTeamMembership } from '@/lib/membership-self-heal';
import { getActiveLeague } from '@/lib/active-league';
import { getLeagueAccess } from '@/lib/league-access';
import { readActiveLeagueId } from '@/lib/league-admin/active-league-cookie';
import { PATHNAME_HEADER } from '@/lib/request-path';
import { pickLeagueSeat, shouldRedirectToSetup } from '@/lib/league-admin/resolve-admin-league';
import { resolveLeagueTier } from '@/lib/league-tier';
import { getTeamTier } from '@/lib/team-tier';
import { getTrainingProgress, hasCoachingRole } from '@/lib/training/get-progress';

export default async function AppLayout({ children }: { children: ReactNode }): Promise<JSX.Element> {
  const supabase = createServerClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) {
    redirect('/login');
  }

  const teams = await getTeamsForUser(supabase, user.id);
  let activeTeam = teams?.[0]?.teams as TeamSummary | undefined;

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

  // Check if user has a Player Pro profile — used to surface the My Profile
  // nav item and to skip team-membership self-healing for player-only users.
  let hasPlayerProfile = false;
  if (db) {
    try {
      const { data: pp } = await db
        .from('player_profiles')
        .select('user_id')
        .eq('user_id', user.id)
        .maybeSingle();
      hasPlayerProfile = !!pp;
    } catch {
      // Non-fatal
    }
  }

  // Self-healing (see lib/membership-self-heal.ts): a NON-admin user with no
  // team_members row gets one back from the team they created or an invite
  // they hold. Platform admins don't need team_members rows —
  // they access teams via the admin panel cookie.
  //
  // Dual-role limitation: a Pro player who is ALSO a coach/invitee will skip
  // this auto-heal on first load because hasPlayerProfile=true short-circuits
  // below. If they land here with activeTeam already set (from getTeamsForUser),
  // nothing to heal. If they don't, visiting /dashboard won't auto-create the
  // team_members row — they'll need to follow their coach invite link or have
  // the coach re-invite them. Low-volume edge case; revisit if it comes up.
  if (!activeTeam && !isPlatformAdmin && !hasPlayerProfile && db) {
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

  // Use the active-team-id cookie (set by middleware when visiting /teams/[id]/*)
  // to show the correct team's branding across all routes.
  const cookieStore = cookies();
  const activeTeamId = cookieStore.get('active-team-id')?.value;
  if (activeTeamId && activeTeamId !== activeTeam?.id && db) {
    const { data: selectedTeam } = await db
      .from('teams')
      .select('id, name, organization, logo_url, primary_color, secondary_color')
      .eq('id', activeTeamId)
      .maybeSingle();
    if (selectedTeam) {
      activeTeam = {
        id: selectedTeam.id,
        name: selectedTeam.name,
        organization: selectedTeam.organization,
        logo_url: selectedTeam.logo_url,
        primary_color: selectedTeam.primary_color,
        secondary_color: selectedTeam.secondary_color,
      };
    }
  }

  // Resolve league context and subscription tier for the active team.
  // For standalone league staff (no team league), use one of their seats.
  let league = activeTeam ? await getActiveLeague(activeTeam.id) : null;
  const subscriptionTier = activeTeam ? await getTeamTier(activeTeam.id) : null;

  // Fallback: if the active team has no league but the user IS league staff,
  // use the league they work on (remembered choice, else first seat) when it
  // has completed setup.
  const staffLeague = league
    ? null
    : pickLeagueSeat(staffSeats, { rememberedLeagueId: readActiveLeagueId() });
  if (!league && staffLeague && staffLeague.setup_completed_at) {
    league = {
      id: staffLeague.id,
      name: staffLeague.name,
      description: staffLeague.description,
      logo_url: staffLeague.logo_url,
      state_code: staffLeague.state_code,
      setup_completed_at: staffLeague.setup_completed_at,
      slug: staffLeague.slug,
    };
  }

  // The shown league's plan, the leagues the user can switch between, and
  // their organizations. Each read is non-fatal.
  let leagueTier: Awaited<ReturnType<typeof resolveLeagueTier>> | undefined;
  if (league && db) leagueTier = await resolveLeagueTier(db, league.id);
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
        leagueTier={leagueTier}
        leagueOptions={leagueOptions}
        organizations={organizations}
        hasPlayerProfile={hasPlayerProfile}
        isLeagueAdmin={leagueAccess?.isLeagueAdmin ?? false}
        leagueSchedulesGames={leagueSchedulesGames}
        userName={userName}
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
