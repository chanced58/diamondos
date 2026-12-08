import type { SupabaseClient } from '@supabase/supabase-js';
import {
  createOrganizationLeagueInputSchema,
  organizationIdInputSchema,
  updateOrganizationInputSchema,
  type OrganizationOverview,
} from '@baseball/shared';
import { authorizeOrganizationAdmin } from './authorize';
import { invalidInput, serviceError, serviceOk, type ServiceResult } from '../result';

/**
 * What an organization's admins do with the organization itself: read its
 * overview (leagues, team counts, admins), edit its name, state and logo, and
 * start a new league in it. A new league's admin seats come from the
 * organization through database triggers; no league_staff row is written here.
 */

function failed<T>(action: string, organizationId: string, actorUserId: string, error: unknown): ServiceResult<T> {
  console.error(`[organizations] ${action} failed organization=${organizationId} actor=${actorUserId}:`, error);
  return serviceError('failed', 'Something went wrong. Please try again.');
}

type OrganizationRow = {
  id: string;
  name: string;
  slug: string;
  logo_url: string | null;
  state_code: string | null;
  auto_created: boolean | null;
};
type LeagueRow = {
  id: string;
  name: string;
  slug: string | null;
  league_type: string | null;
  current_season: string | null;
  setup_completed_at: string | null;
  schedules_games: boolean;
};
type StaffRow = { id: string; user_id: string };
type ProfileRow = { id: string; first_name: string | null; last_name: string | null; email: string | null };

function personName(profile: ProfileRow | undefined): string {
  if (!profile) return 'Unknown';
  return `${profile.first_name ?? ''} ${profile.last_name ?? ''}`.trim() || profile.email || 'Unknown';
}

function countBy<T>(rows: T[], key: (row: T) => string | null | undefined): Map<string, number> {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const value = key(row);
    if (value) counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return counts;
}

export async function loadOrganizationOverview(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<OrganizationOverview>> {
  const parsed = organizationIdInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { organizationId } = parsed.data;

  const access = await authorizeOrganizationAdmin(db, actorUserId, organizationId);
  if (!access.ok) return access;

  const [organizationRead, leaguesRead, staffRead] = await Promise.all([
    db.from('organizations').select('id, name, slug, logo_url, state_code, auto_created').eq('id', organizationId).maybeSingle(),
    db
      .from('leagues')
      .select('id, name, slug, league_type, current_season, setup_completed_at, schedules_games')
      .eq('organization_id', organizationId)
      .order('name'),
    db.from('organization_staff').select('id, user_id, joined_at').eq('organization_id', organizationId).eq('is_active', true).order('joined_at'),
  ]);
  const readError = organizationRead.error ?? leaguesRead.error ?? staffRead.error;
  if (readError) return failed('loadOrganizationOverview', organizationId, actorUserId, readError);
  const organization = organizationRead.data as OrganizationRow | null;
  if (!organization) return serviceError('not_found', 'Organization not found.');

  const leagues = (leaguesRead.data ?? []) as LeagueRow[];
  const staff = (staffRead.data ?? []) as StaffRow[];
  const leagueIds = leagues.map((league) => league.id);
  const userIds = staff.map((seat) => seat.user_id);

  const [membersRead, profilesRead] = await Promise.all([
    leagueIds.length > 0
      ? db.from('league_members').select('league_id, team_id').in('league_id', leagueIds).eq('is_active', true).not('team_id', 'is', null)
      : Promise.resolve({ data: [], error: null }),
    userIds.length > 0
      ? db.from('user_profiles').select('id, first_name, last_name, email').in('id', userIds)
      : Promise.resolve({ data: [], error: null }),
  ]);
  const detailError = membersRead.error ?? profilesRead.error;
  if (detailError) return failed('loadOrganizationOverview', organizationId, actorUserId, detailError);

  const members = (membersRead.data ?? []) as Array<{ league_id: string; team_id: string | null }>;
  const teamCounts = countBy(members, (member) => (member.team_id ? member.league_id : null));
  const profiles = new Map(((profilesRead.data ?? []) as ProfileRow[]).map((profile) => [profile.id, profile]));

  return serviceOk({
    organization: {
      id: organization.id,
      name: organization.name,
      slug: organization.slug,
      logoUrl: organization.logo_url,
      stateCode: organization.state_code,
      autoCreated: organization.auto_created === true,
    },
    leagues: leagues.map((league) => ({
      id: league.id,
      name: league.name,
      slug: league.slug,
      leagueType: league.league_type,
      currentSeason: league.current_season,
      setupCompleted: league.setup_completed_at !== null,
      schedulesGames: league.schedules_games === true,
      teamCount: teamCounts.get(league.id) ?? 0,
    })),
    admins: staff.map((seat) => {
      const profile = profiles.get(seat.user_id);
      return {
        staffId: seat.id,
        userId: seat.user_id,
        name: personName(profile),
        email: profile?.email ?? null,
        isSelf: seat.user_id === actorUserId,
      };
    }),
  });
}

/** Writes the name, state and logo only; the slug and creator never change here. */
export async function updateOrganization(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<{ organizationId: string }>> {
  const parsed = updateOrganizationInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { organizationId, name, stateCode, logoUrl } = parsed.data;

  const access = await authorizeOrganizationAdmin(db, actorUserId, organizationId);
  if (!access.ok) return access;

  const changes: { name: string; state_code?: string | null; logo_url?: string | null } = { name };
  if (stateCode !== undefined) changes.state_code = stateCode ? stateCode.toUpperCase() : null;
  if (logoUrl !== undefined) changes.logo_url = logoUrl;

  const { error } = await db.from('organizations').update(changes).eq('id', organizationId);
  if (error) return failed('updateOrganization', organizationId, actorUserId, error);
  return serviceOk({ organizationId });
}

export async function createOrganizationLeague(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<{ leagueId: string }>> {
  const parsed = createOrganizationLeagueInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { organizationId, name, schedulesGames } = parsed.data;

  const access = await authorizeOrganizationAdmin(db, actorUserId, organizationId);
  if (!access.ok) return access;

  const { data: organization, error: organizationError } = await db
    .from('organizations')
    .select('state_code')
    .eq('id', organizationId)
    .maybeSingle();
  if (organizationError) return failed('createOrganizationLeague', organizationId, actorUserId, organizationError);
  const stateCode = (organization as { state_code: string | null } | null)?.state_code ?? null;

  const { data: league, error: leagueError } = await db
    .from('leagues')
    .insert({ name, organization_id: organizationId, schedules_games: schedulesGames, state_code: stateCode, created_by: actorUserId })
    .select('id')
    .single();
  if (leagueError || !league) return failed('createOrganizationLeague', organizationId, actorUserId, leagueError);
  const leagueId = (league as { id: string }).id;

  // As createLeagueAction does; a trigger adds the channel's members.
  const { error: channelError } = await db.from('league_channels').insert({
    league_id: leagueId,
    channel_type: 'announcement',
    name: 'League Announcements',
    description: 'Official league-wide announcements',
    created_by: actorUserId,
  });
  if (channelError) {
    const { error: cleanupError } = await db.from('leagues').delete().eq('id', leagueId);
    if (cleanupError) console.error(`[organizations] cleanup of league=${leagueId} failed:`, cleanupError);
    return failed('createOrganizationLeague', organizationId, actorUserId, channelError);
  }
  return serviceOk({ leagueId });
}
