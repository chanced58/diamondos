import type { SupabaseClient } from '@supabase/supabase-js';
import { getOrganizationsForUser } from '@baseball/database';
import {
  MIN_SUPPORTED_MOBILE_VERSION,
  MOBILE_API_VERSION,
  MOBILE_APP_UPDATE_URL,
  SubscriptionTier,
  type MeLeagueRole,
  type MeOrganizationRole,
  type MeResponse,
  type MeTeamMembership,
} from '@baseball/shared';
import { resolveTeamTier } from '@/lib/team-tier';
import { loadFeaturesWithTier } from '@/lib/features/effective-features';
import { readEntityPlans } from '@/lib/services/plan-features/entity-features';
import { ensureChannelMembership, healMissingTeamMembership } from '@/lib/membership-self-heal';

interface MembershipTeam {
  name: string;
  organization: string | null;
  logo_url: string | null;
}

interface MembershipRow {
  team_id: string;
  role: string;
  teams: MembershipTeam | MembershipTeam[] | null;
}

interface LeagueStaffRow {
  league_id: string;
  role: MeLeagueRole['role'];
  leagues: { name: string; slug: string | null } | { name: string; slug: string | null }[] | null;
}

/**
 * Builds the mobile bootstrap payload (`GET /api/m/v1/me`) for `user`.
 *
 * Runs the same membership/channel self-healing as the web app shell first,
 * so a user whose first launch is on mobile isn't stranded without teams.
 * `db` must be a service-role client: tiers live in `subscriptions`, which
 * RLS hides from users, and the self-healing writes rows users can't.
 */
export async function loadMe(
  db: SupabaseClient,
  user: { id: string; email?: string | null },
): Promise<MeResponse> {
  let membershipRows = await readMemberships(db, user.id);

  if (membershipRows.length === 0) {
    // A recruiting profile doesn't stop healing: a rostered player may have one,
    // and healing finds nothing for a self-signup player.
    if (!(await readIsPlatformAdmin(db, user.id))) {
      const healedTeam = await healMissingTeamMembership(db, user);
      if (healedTeam) membershipRows = await readMemberships(db, user.id);
    }
  }

  const teamIds = membershipRows.map((row) => row.team_id);
  await ensureChannelMembership(db, user.id, teamIds);

  const [playerIdByTeam, tournamentOnlyTeamIds, resolvedByTeam, leagueRoles, organizationRoles, profile] = await Promise.all([
    readPlayerIds(db, user.id),
    readTournamentOnlyTeamIds(db, teamIds),
    loadFeaturesWithTier(db, 'team', teamIds),
    readLeagueRoles(db, user.id),
    readOrganizationRoles(db, user.id),
    readProfile(db, user.id),
  ]);

  // The tier and features come from the same resolver rows so they agree; a
  // team whose features fell back (tier null) gets the TS-resolved tier.
  const [fallbackEntries, planSources] = await Promise.all([
    Promise.all(
      teamIds
        .filter((teamId) => resolvedByTeam.get(teamId)?.tier == null)
        .map(async (teamId) => [teamId, await resolveTeamTier(db, teamId)] as const),
    ),
    readPlanSources(db, [...tournamentOnlyTeamIds]),
  ]);
  const fallbackTiers = new Map(fallbackEntries);

  const memberships: MeTeamMembership[] = membershipRows.map((row) => {
    const team = Array.isArray(row.teams) ? row.teams[0] ?? null : row.teams;
    const resolved = resolvedByTeam.get(row.team_id);
    const tier = resolved?.tier ?? fallbackTiers.get(row.team_id) ?? SubscriptionTier.FREE;
    return {
      teamId: row.team_id,
      teamName: team?.name ?? 'Team',
      organization: team?.organization ?? null,
      // Shown whenever saved, as on the web sidebar: only uploading needs Custom branding.
      logoUrl: team?.logo_url ?? null,
      role: row.role,
      playerId: playerIdByTeam.get(row.team_id) ?? null,
      isTournamentTeam: tournamentOnlyTeamIds.has(row.team_id),
      // Installed apps refuse the whole payload for a tier they don't know.
      tier: tier === SubscriptionTier.ALL_STAR ? 'pro' : tier,
      plan: tier,
      ...(planSources.has(row.team_id) ? { planSource: planSources.get(row.team_id) } : {}),
      features: [...(resolved?.features ?? [])],
    };
  });

  return {
    apiVersion: MOBILE_API_VERSION,
    user: {
      id: user.id,
      email: user.email ?? null,
      firstName: profile?.first_name ?? null,
      lastName: profile?.last_name ?? null,
    },
    memberships,
    leagueRoles,
    // Left out when the read failed, so the app keeps the roles it last had.
    ...(organizationRoles ? { organizationRoles } : {}),
    minSupportedAppVersion: MIN_SUPPORTED_MOBILE_VERSION,
    appUpdateUrl: MOBILE_APP_UPDATE_URL,
  };
}

async function readMemberships(db: SupabaseClient, userId: string): Promise<MembershipRow[]> {
  const { data, error } = await db
    .from('team_members')
    .select('team_id, role, teams(name, organization, logo_url)')
    .eq('user_id', userId)
    .eq('is_active', true);
  if (error) throw new Error(`team_members read failed for user ${userId}: ${error.message}`);
  return (data ?? []) as unknown as MembershipRow[];
}

async function readIsPlatformAdmin(db: SupabaseClient, userId: string): Promise<boolean> {
  const { data } = await db.from('user_profiles').select('is_platform_admin').eq('id', userId).maybeSingle();
  return data?.is_platform_admin === true;
}

async function readPlayerIds(db: SupabaseClient, userId: string): Promise<Map<string, string>> {
  const { data, error } = await db.from('players').select('id, team_id').eq('user_id', userId);
  if (error) console.warn(`[me] players read failed user=${userId}:`, error.message);
  const playerIdByTeam = new Map<string, string>();
  for (const player of (data ?? []) as Array<{ id: string; team_id: string | null }>) {
    if (player.team_id) playerIdByTeam.set(player.team_id, player.id);
  }
  return playerIdByTeam;
}

async function readTournamentOnlyTeamIds(db: SupabaseClient, teamIds: string[]): Promise<Set<string>> {
  if (teamIds.length === 0) return new Set();
  const { data, error } = await db
    .from('tournament_teams')
    .select('team_id')
    .eq('is_tournament_only', true)
    .in('team_id', teamIds);
  if (error) console.warn('[me] tournament_teams read failed:', error.message);
  return new Set(((data ?? []) as Array<{ team_id: string }>).map((row) => row.team_id));
}

/** Whose plan decides each tournament-only team's tier; empty when it couldn't be read. */
async function readPlanSources(db: SupabaseClient, teamIds: string[]): Promise<Map<string, string | null>> {
  if (teamIds.length === 0) return new Map();
  try {
    const plans = await readEntityPlans(db, 'team', teamIds);
    return new Map([...plans].map(([teamId, plan]) => [teamId, plan.source_entity_type]));
  } catch (err) {
    console.warn('[me] entity_plans read failed:', err);
    return new Map();
  }
}

async function readLeagueRoles(db: SupabaseClient, userId: string): Promise<MeLeagueRole[]> {
  const { data, error } = await db
    .from('league_staff')
    .select('league_id, role, leagues(name, slug)')
    .eq('user_id', userId)
    .eq('is_active', true);
  if (error) {
    console.warn(`[me] league_staff read failed user=${userId}:`, error.message);
    return [];
  }
  return ((data ?? []) as unknown as LeagueStaffRow[]).map((row) => {
    const league = Array.isArray(row.leagues) ? row.leagues[0] ?? null : row.leagues;
    return {
      leagueId: row.league_id,
      leagueName: league?.name ?? 'League',
      leagueSlug: league?.slug ?? null,
      role: row.role,
    };
  });
}

/** The user's organization seats, or undefined when they couldn't be read. */
async function readOrganizationRoles(db: SupabaseClient, userId: string): Promise<MeOrganizationRole[] | undefined> {
  try {
    const organizations = await getOrganizationsForUser(db, userId);
    return organizations.map((org) => ({
      organizationId: org.id,
      organizationName: org.name,
      organizationSlug: org.slug,
    }));
  } catch (err) {
    console.warn(`[me] organization_staff read failed user=${userId}:`, err instanceof Error ? err.message : err);
    return undefined;
  }
}

async function readProfile(db: SupabaseClient, userId: string) {
  const { data } = await db
    .from('user_profiles')
    .select('first_name, last_name')
    .eq('id', userId)
    .maybeSingle();
  return data as { first_name: string | null; last_name: string | null } | null;
}
