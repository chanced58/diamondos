import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/stateless-client';
import { redirect } from 'next/navigation';
import type { ExistingRosterPlayer } from '@baseball/shared';
import { createServerClient } from '@/lib/supabase/server';
import { resolveAdminLeague, type AdminLeague } from '@/lib/league-admin/resolve-admin-league';

/** What the add-players pages and the league team roster read and check, with the service role. */

export type SearchParams = Record<string, string | string[] | undefined>;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string): boolean {
  return UUID_RE.test(value);
}

/** A service-role client whose reads are never cached. */
export function rosterServiceClient(): SupabaseClient {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    global: { fetch: (input, init) => fetch(input, { ...init, cache: 'no-store' }) },
  });
}

/** Logs a failed read with its ids and throws to the error page, so it never looks like an empty roster. */
export function failRead(what: string, ids: string, error: unknown): never {
  console.error(`[roster-entry] ${what} read failed ${ids}:`, error);
  throw new Error('Unable to load this roster. Please try again.');
}

export interface ActiveRosterPlayer {
  id: string;
  firstName: string;
  lastName: string;
  /** The number on the active membership, the one the database keeps unique. */
  jersey: number | null;
  primaryPosition: string | null;
  bats: string | null;
  throws: string | null;
}

/** A real team's active players, sorted by last name. */
export async function loadActiveRoster(db: SupabaseClient, teamId: string): Promise<ActiveRosterPlayer[]> {
  const [players, memberships] = await Promise.all([
    db
      .from('players')
      .select('id, first_name, last_name, primary_position, bats, throws')
      .eq('team_id', teamId)
      .eq('is_active', true)
      .order('last_name')
      .order('first_name'),
    db.from('player_team_memberships').select('player_id, jersey_number').eq('team_id', teamId).eq('is_active', true),
  ]);
  if (players.error) failRead('players', `team=${teamId}`, players.error);
  if (memberships.error) failRead('memberships', `team=${teamId}`, memberships.error);

  const jerseys = new Map((memberships.data ?? []).map((row) => [row.player_id as string, row.jersey_number as number | null]));
  return (players.data ?? []).map((player) => ({
    id: player.id,
    firstName: player.first_name,
    lastName: player.last_name,
    jersey: jerseys.get(player.id) ?? null,
    primaryPosition: player.primary_position,
    bats: player.bats,
    throws: player.throws,
  }));
}

/** The team's players as the entry table checks new rows against them. */
export async function loadExistingPlayers(db: SupabaseClient, teamId: string): Promise<ExistingRosterPlayer[]> {
  const players = await loadActiveRoster(db, teamId);
  return players.map(({ firstName, lastName, jersey }) => ({
    firstName,
    lastName,
    jersey: jersey === null ? null : String(jersey),
  }));
}

/** The league the page works on. Anyone who is not an admin of it goes to League Admin. */
export async function requireAdminLeague(
  searchParams: SearchParams,
): Promise<{ db: SupabaseClient; league: AdminLeague; leagueAdminHref: string }> {
  const supabase = createServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect('/login');

  const db = rosterServiceClient();
  const requested = typeof searchParams.leagueId === 'string' ? searchParams.leagueId : undefined;
  const league = await resolveAdminLeague(supabase, db, user.id, requested);
  if (!league) redirect('/league/admin');
  const leagueAdminHref = `/league/admin?leagueId=${encodeURIComponent(league.id)}`;
  if (!league.isLeagueAdmin) redirect(leagueAdminHref);
  return { db, league, leagueAdminHref };
}

/** As `requireAdminLeague`, for one active real team of that league. Any other team goes to League Admin. */
export async function requireLeagueTeam(teamId: string, searchParams: SearchParams) {
  const context = await requireAdminLeague(searchParams);
  const { db, league, leagueAdminHref } = context;
  if (!isUuid(teamId)) redirect(leagueAdminHref);

  const { data, error } = await db
    .from('league_members')
    .select('teams(name)')
    .eq('league_id', league.id)
    .eq('team_id', teamId)
    .eq('is_active', true)
    .limit(1)
    .maybeSingle();
  if (error) failRead('league team', `league=${league.id} team=${teamId}`, error);
  const teams = data?.teams as { name: string } | { name: string }[] | null | undefined;
  const team = Array.isArray(teams) ? teams[0] : teams;
  if (!team) redirect(leagueAdminHref);

  const rosterHref = `/league/admin/teams/${teamId}?leagueId=${encodeURIComponent(league.id)}`;
  return { ...context, teamName: team.name, rosterHref };
}

/** Only `new=1` exactly means the team was just created. */
export function isNewTeam(searchParams: SearchParams): boolean {
  return searchParams.new === '1';
}

/** Whether players can be added to an opponent team here: league-owned, not linked to a real team, not historical. */
export function canAddOpponentPlayers(team: {
  league_id: string | null;
  team_id: string | null;
  linked_team_id: string | null;
  is_historical: boolean;
}): boolean {
  return team.league_id !== null && team.team_id === null && team.linked_team_id === null && !team.is_historical;
}
