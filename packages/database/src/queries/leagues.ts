import type { SupabaseClient } from '@supabase/supabase-js';

// Use SupabaseClient<any> because the league tables are not yet in the
// generated Database type. After running `supabase db reset` and
// `pnpm --filter @baseball/database gen-types`, these can be switched
// back to TypedSupabaseClient.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyClient = SupabaseClient<any>;

export type LeagueListItem = {
  id: string;
  name: string;
  description: string | null;
  state_code: string | null;
  created_at: string;
  team_count: number;
  staff_count: number;
};

/**
 * Get all leagues with team and staff counts.
 */
export async function getAllLeagues(client: AnyClient): Promise<LeagueListItem[]> {
  const { data, error } = await client
    .from('leagues')
    .select('id, name, description, state_code, created_at, league_members(count), league_staff(count)')
    .order('created_at', { ascending: false });
  if (error) throw error;
  return (data ?? []).map((l: any) => ({
    id: l.id,
    name: l.name,
    description: l.description,
    state_code: l.state_code,
    created_at: l.created_at,
    team_count: l.league_members?.[0]?.count ?? 0,
    staff_count: l.league_staff?.[0]?.count ?? 0,
  }));
}

export type LeagueSummary = {
  id: string;
  name: string;
  description: string | null;
  logo_url: string | null;
  state_code: string | null;
  setup_completed_at: string | null;
  slug: string | null;
};

export type LeagueMember = {
  id: string;
  team_id: string | null;
  opponent_team_id: string | null;
  league_id: string;
  division_id: string | null;
  is_active: boolean;
  teams: {
    id: string;
    name: string;
    organization: string | null;
    logo_url: string | null;
    primary_color: string | null;
    secondary_color: string | null;
  } | null;
  opponent_teams: {
    id: string;
    name: string;
    abbreviation: string | null;
    city: string | null;
    logo_url: string | null;
  } | null;
  league_divisions: { id: string; name: string } | null;
};

/** @deprecated Use LeagueMember instead */
export type LeagueTeam = LeagueMember;

const LEAGUE_MEMBER_SELECT = `
  id, team_id, opponent_team_id, league_id, division_id, is_active,
  teams(id, name, organization, logo_url, primary_color, secondary_color),
  opponent_teams(id, name, abbreviation, city, logo_url),
  league_divisions(id, name)
`;

export type LeagueDivision = {
  id: string;
  league_id: string;
  name: string;
};

/**
 * Get the league for a team. Returns null if the team is not in any league.
 * If a team is in multiple leagues, returns the first active one.
 */
export async function getLeagueForTeam(
  client: AnyClient,
  teamId: string,
): Promise<LeagueSummary | null> {
  const { data, error } = await client
    .from('league_members')
    .select('leagues(id, name, description, logo_url, state_code, setup_completed_at, slug)')
    .eq('team_id', teamId)
    .eq('is_active', true)
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  if (!data?.leagues) return null;
  const league = Array.isArray(data.leagues) ? data.leagues[0] : data.leagues;
  return league ?? null;
}

/**
 * Get ALL members (platform teams + opponent teams) in a league regardless of active status.
 * Use this in admin views where inactive teams should be visible.
 */
export async function getLeagueTeamsAll(
  client: AnyClient,
  leagueId: string,
): Promise<LeagueMember[]> {
  const { data, error } = await client
    .from('league_members')
    .select(LEAGUE_MEMBER_SELECT)
    .eq('league_id', leagueId);
  if (error) throw error;
  return (data ?? []) as unknown as LeagueMember[];
}

/**
 * Get active members (platform teams + opponent teams) in a league with their division info.
 */
export async function getLeagueTeams(
  client: AnyClient,
  leagueId: string,
) {
  const { data, error } = await client
    .from('league_members')
    .select(LEAGUE_MEMBER_SELECT)
    .eq('league_id', leagueId)
    .eq('is_active', true);
  if (error) throw error;
  return (data ?? []) as unknown as LeagueMember[];
}

/**
 * Get platform team IDs in a league (excludes opponent teams).
 */
export async function getLeagueTeamIds(
  client: AnyClient,
  leagueId: string,
): Promise<string[]> {
  const { data, error } = await client
    .from('league_members')
    .select('team_id')
    .eq('league_id', leagueId)
    .eq('is_active', true)
    .not('team_id', 'is', null);
  if (error) throw error;
  return (data ?? []).map((r: any) => r.team_id);
}

/**
 * Get opponent team IDs in a league.
 */
export async function getLeagueOpponentTeamIds(
  client: AnyClient,
  leagueId: string,
): Promise<string[]> {
  const { data, error } = await client
    .from('league_members')
    .select('opponent_team_id')
    .eq('league_id', leagueId)
    .eq('is_active', true)
    .not('opponent_team_id', 'is', null);
  if (error) throw error;
  return (data ?? []).map((r: any) => r.opponent_team_id);
}

/** Display name for any league member (platform or opponent). */
export function leagueMemberName(m: LeagueMember): string {
  if (m.teams) return m.teams.name;
  if (m.opponent_teams) return m.opponent_teams.name;
  return 'Unknown';
}

/**
 * Get league staff members.
 */
export async function getLeagueStaff(
  client: AnyClient,
  leagueId: string,
) {
  const { data, error } = await client
    .from('league_staff')
    .select('id, league_id, user_id, role, is_active, org_granted, user_profiles(id, first_name, last_name, email)')
    .eq('league_id', leagueId)
    .eq('is_active', true);
  if (error) throw error;
  return data ?? [];
}

/**
 * Get divisions for a league.
 */
export async function getLeagueDivisions(
  client: AnyClient,
  leagueId: string,
): Promise<LeagueDivision[]> {
  const { data, error } = await client
    .from('league_divisions')
    .select('id, league_id, name')
    .eq('league_id', leagueId)
    .order('name');
  if (error) throw error;
  return data ?? [];
}

export type LeagueSeat = LeagueSummary & {
  role: 'league_admin' | 'league_manager';
  organization_id: string | null;
  organization_name: string | null;
  league_type: string | null;
  level: string | null;
  current_season: string | null;
};

/** Machine-independent ascending text order. */
function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Order seats by organization name (standalone leagues last), then league
 * name, then league id, so "first seat" is stable.
 */
export function sortLeagueSeats<T extends { id: string; name: string; organization_name: string | null }>(
  seats: T[],
): T[] {
  return [...seats].sort((a, b) => {
    if (a.organization_name !== b.organization_name) {
      if (a.organization_name === null) return 1;
      if (b.organization_name === null) return -1;
      const byOrg = compareText(a.organization_name, b.organization_name);
      if (byOrg !== 0) return byOrg;
    }
    return compareText(a.name, b.name) || compareText(a.id, b.id);
  });
}

/**
 * Every league where the user holds an active staff seat, with the league's
 * organization (if any). Sorted in TypeScript because PostgREST can't order
 * by a nested-join column reliably.
 */
export async function getLeagueSeatsForUser(
  client: AnyClient,
  userId: string,
): Promise<LeagueSeat[]> {
  const { data, error } = await client
    .from('league_staff')
    .select(
      'role, leagues(id, name, description, logo_url, state_code, setup_completed_at, slug, league_type, level, current_season, organization_id, organizations(name))',
    )
    .eq('user_id', userId)
    .eq('is_active', true);
  if (error) throw error;
  const seats: LeagueSeat[] = [];
  for (const row of (data ?? []) as any[]) {
    const league = Array.isArray(row.leagues) ? row.leagues[0] : row.leagues;
    if (!league) continue;
    const org = Array.isArray(league.organizations) ? league.organizations[0] : league.organizations;
    const { organizations: _organizations, ...fields } = league;
    seats.push({ ...fields, role: row.role, organization_name: org?.name ?? null });
  }
  return sortLeagueSeats(seats);
}

/**
 * Get the user's first league seat (stable order, see getLeagueSeatsForUser).
 * Used to detect league admins who need to complete setup.
 */
export async function getLeagueForStaff(
  client: AnyClient,
  userId: string,
): Promise<LeagueSeat | null> {
  return (await getLeagueSeatsForUser(client, userId))[0] ?? null;
}

/**
 * Get league channels that a user is a member of.
 */
export async function getLeagueChannelsForUser(
  client: AnyClient,
  leagueId: string,
  userId: string,
) {
  const { data, error } = await client
    .from('league_channel_members')
    .select('league_channel_id, can_post, league_channels!inner(id, league_id, channel_type, name, description)')
    .eq('user_id', userId)
    .eq('league_channels.league_id', leagueId);
  if (error) throw error;

  return (data ?? []).map((row: any) => {
    const ch = Array.isArray(row.league_channels) ? row.league_channels[0] : row.league_channels;
    return {
      id: ch!.id,
      league_id: ch!.league_id,
      channel_type: ch!.channel_type as 'announcement' | 'topic' | 'direct',
      name: ch!.name,
      description: ch!.description,
      can_post: row.can_post,
    };
  });
}
