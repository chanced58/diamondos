import type { SupabaseClient } from '@supabase/supabase-js';
import { readPlayerProStates, type PlayerProState } from '@/lib/player-pro-status';
import { appliedLeagueTier, needsOrganizationPlan, type PlanRecord, type PlanTier } from '@baseball/shared';
import { authorizePlatformAdmin } from '../organizations/authorize';
import { IN_CHUNK_SIZE, inChunks } from '../chunked-in';
import { serviceError, serviceOk, type ServiceResult } from '../result';
import { buildPlayerAssignments, type PlayerAssignmentRow } from './assignments';

/**
 * Read-only loaders for the platform admin pages: Organizations, their
 * leagues and teams, an organization's players, and independent teams. All run
 * with the service-role client and authorize the actor as a platform admin
 * first. A record reached through the wrong parent (a league under another
 * organization, a team outside the league) answers not_found.
 */

const PLAYER_PAGE_SIZE = 100;
/** PostgREST returns at most 1000 rows per request. */
const READ_PAGE_SIZE = 1000;
const NOT_STAFF_ROLES = ['player', 'parent'];

type Row = Record<string, unknown>;

class ReadFailure extends Error {
  constructor(readonly cause: unknown) {
    super('read failed');
  }
}

function failed<T>(action: string, subject: string, actorUserId: string, error: unknown): ServiceResult<T> {
  const ids = subject ? ` ${subject}` : '';
  const cause = error instanceof ReadFailure ? error.cause : error;
  console.error(`[platform-admin] ${action} failed${ids} actor=${actorUserId}:`, cause);
  return serviceError('failed', 'Something went wrong. Please try again.');
}

/** Every row of a read, a page at a time (the server caps a response). Throws on a query error. */
async function readAll<T = Row>(
  page: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>,
): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += READ_PAGE_SIZE) {
    const { data, error } = await page(from, from + READ_PAGE_SIZE - 1);
    if (error) throw new ReadFailure(error);
    const batch = (data ?? []) as T[];
    rows.push(...batch);
    if (batch.length < READ_PAGE_SIZE) return rows;
  }
}

/** `readAll` for each chunk of an id list, so neither the URL nor the row cap truncates it. */
function readByIds<T = Row>(
  ids: readonly string[],
  page: (chunk: string[], from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>,
): Promise<T[]> {
  return inChunks(ids, IN_CHUNK_SIZE, (chunk) => readAll<T>((from, to) => page(chunk, from, to)));
}

/** Statuses of an open record (one per entity); cancelled and expired ones are history. */
const OPEN_PLAN_STATUSES = ['active', 'trial', 'past_due'];

/** The organization's open plan record, null when it has none. Throws on a query error. */
/** The plan columns the admin pages show. */
const PLAN_COLUMNS = 'tier, status, includes_player_pro, player_pro_grace_days';

interface PlanRow {
  tier: PlanRecord['tier'];
  status: PlanRecord['status'];
  includes_player_pro: boolean;
  player_pro_grace_days: number;
}

function toPlanRecord(row: PlanRow): PlanRecord {
  return {
    tier: row.tier,
    status: row.status,
    includesPlayerPro: row.includes_player_pro,
    playerProGraceDays: row.player_pro_grace_days,
  };
}

async function readOrganizationPlan(db: SupabaseClient, organizationId: string): Promise<PlanRecord | null> {
  const { data, error } = await db
    .from('subscriptions')
    .select(PLAN_COLUMNS)
    .eq('organization_id', organizationId)
    .in('status', OPEN_PLAN_STATUSES)
    .maybeSingle();
  if (error) throw new ReadFailure(error);
  return data ? toPlanRecord(data as PlanRow) : null;
}

/** The league's own open plan record, null when it has none. Throws on a query error. */
async function readLeaguePlan(db: SupabaseClient, leagueId: string): Promise<PlanRecord | null> {
  const { data, error } = await db
    .from('subscriptions')
    .select(PLAN_COLUMNS)
    .eq('league_id', leagueId)
    .in('status', OPEN_PLAN_STATUSES)
    .maybeSingle();
  if (error) throw new ReadFailure(error);
  return data ? toPlanRecord(data as PlanRow) : null;
}

async function countOrganizationLeagues(db: SupabaseClient, organizationId: string): Promise<number> {
  const { count, error } = await db
    .from('leagues')
    .select('id', { count: 'exact', head: true })
    .eq('organization_id', organizationId);
  if (error) throw new ReadFailure(error);
  return count ?? 0;
}

function nameOf(profile: { first_name?: string | null; last_name?: string | null } | undefined): string {
  return `${profile?.first_name ?? ''} ${profile?.last_name ?? ''}`.trim();
}

async function readProfiles(db: SupabaseClient, userIds: string[]): Promise<Map<string, Row>> {
  const profiles = await readByIds(userIds, (chunk, from, to) =>
    db.from('user_profiles').select('id, first_name, last_name').in('id', chunk).order('id').range(from, to),
  );
  return new Map(profiles.map((profile) => [profile.id as string, profile]));
}

/** user ids (of the given ones) with Player Pro: their own subscription, roster coverage or its grace. */
async function readProUserIds(db: SupabaseClient, userIds: string[]): Promise<Set<string>> {
  let states: Map<string, PlayerProState>;
  try {
    states = await readPlayerProStates(db, userIds);
  } catch (error) {
    throw new ReadFailure(error);
  }
  return new Set([...states].filter(([, state]) => state.isPro).map(([userId]) => userId));
}

interface LeagueRef {
  id: string;
  name: string;
}

/** The inputs of `buildPlayerAssignments` for some leagues (everything but the filter). */
async function readAssignmentInput(db: SupabaseClient, leagues: LeagueRef[]) {
  const leagueIds = leagues.map((league) => league.id);
  const members = await readByIds<{ league_id: string; team_id: string }>(leagueIds, (chunk, from, to) =>
    db
      .from('league_members')
      .select('league_id, team_id')
      .in('league_id', chunk)
      .eq('is_active', true)
      .not('team_id', 'is', null)
      .order('id')
      .range(from, to),
  );
  const teamIds = [...new Set(members.map((member) => member.team_id))];
  const [teams, membershipRows, registrationRows] = await Promise.all([
    readByIds<{ id: string; name: string }>(teamIds, (chunk, from, to) =>
      db.from('teams').select('id, name').in('id', chunk).order('id').range(from, to),
    ),
    readByIds<{ player_id: string; team_id: string; jersey_number: number | null }>(teamIds, (chunk, from, to) =>
      db
        .from('player_team_memberships')
        .select('player_id, team_id, jersey_number')
        .in('team_id', chunk)
        .eq('is_active', true)
        .order('id')
        .range(from, to),
    ),
    readByIds<{ player_id: string; league_id: string }>(leagueIds, (chunk, from, to) =>
      // The primary key (league_id, player_id): a player is in several leagues,
      // so player_id alone would let pages repeat or skip rows.
      db
        .from('league_players')
        .select('player_id, league_id')
        .in('league_id', chunk)
        .order('league_id')
        .order('player_id')
        .range(from, to),
    ),
  ]);

  const playerIds = [...new Set([...membershipRows.map((row) => row.player_id), ...registrationRows.map((row) => row.player_id)])];
  const playerRows = await readByIds<{ id: string; first_name: string; last_name: string; user_id: string | null; is_guest_only: boolean }>(
    playerIds,
    (chunk, from, to) =>
      db.from('players').select('id, first_name, last_name, user_id, is_guest_only').in('id', chunk).order('id').range(from, to),
  );
  const players = playerRows.filter((player) => !player.is_guest_only);
  const realPlayerIds = new Set(players.map((player) => player.id));
  const userIds = [...new Set(players.map((player) => player.user_id).filter((id): id is string => id !== null))];
  const proUserIds = await readProUserIds(db, userIds);

  const teamNames = new Map(teams.map((team) => [team.id, team.name]));
  return {
    leagues,
    memberTeams: members.map((member) => ({
      leagueId: member.league_id,
      teamId: member.team_id,
      teamName: teamNames.get(member.team_id) ?? '',
    })),
    memberships: membershipRows
      .filter((row) => realPlayerIds.has(row.player_id))
      .map((row) => ({
        playerId: row.player_id,
        teamId: row.team_id,
        jerseyNumber: row.jersey_number === null ? null : String(row.jersey_number),
      })),
    registrations: registrationRows
      .filter((row) => realPlayerIds.has(row.player_id))
      .map((row) => ({ playerId: row.player_id, leagueId: row.league_id })),
    players: players.map((player) => ({
      id: player.id,
      firstName: player.first_name,
      lastName: player.last_name,
      userId: player.user_id,
    })),
    proUserIds,
  };
}

export async function loadOrganizationTree(
  db: SupabaseClient,
  actorUserId: string,
): Promise<
  ServiceResult<
    Array<{ id: string; name: string; slug: string; autoCreated: boolean; leagueCount: number; teamCount: number; playerCount: number }>
  >
> {
  const access = await authorizePlatformAdmin(db, actorUserId);
  if (!access.ok) return access;

  try {
    const [organizations, leagues] = await Promise.all([
      readAll<{ id: string; name: string; slug: string; auto_created: boolean }>((from, to) =>
        db.from('organizations').select('id, name, slug, auto_created').order('name').order('id').range(from, to),
      ),
      readAll<{ id: string; name: string; organization_id: string }>((from, to) =>
        db.from('leagues').select('id, name, organization_id').order('id').range(from, to),
      ),
    ]);
    const input = await readAssignmentInput(db, leagues);
    const assignments = buildPlayerAssignments(input);
    // Teams in a league are real teams and league-owned opponent teams alike.
    const members = await readAll<{ league_id: string; team_id: string | null; opponent_team_id: string | null }>((from, to) =>
      db.from('league_members').select('league_id, team_id, opponent_team_id').eq('is_active', true).order('id').range(from, to),
    );

    return serviceOk(
      organizations.map((organization) => {
        const leagueIds = new Set(leagues.filter((league) => league.organization_id === organization.id).map((league) => league.id));
        const teamIds = new Set(
          members
            .filter((member) => leagueIds.has(member.league_id))
            .map((member) => member.team_id ?? member.opponent_team_id),
        );
        const playerIds = new Set(assignments.filter((row) => leagueIds.has(row.leagueId)).map((row) => row.playerId));
        return {
          id: organization.id,
          name: organization.name,
          slug: organization.slug,
          autoCreated: organization.auto_created,
          leagueCount: leagueIds.size,
          teamCount: teamIds.size,
          playerCount: playerIds.size,
        };
      }),
    );
  } catch (error) {
    return failed('loadOrganizationTree', '', actorUserId, error);
  }
}

export async function loadOrganizationDetail(
  db: SupabaseClient,
  actorUserId: string,
  organizationId: string,
): Promise<
  ServiceResult<{
    organization: { id: string; name: string; stateCode: string | null; autoCreated: boolean };
    leagues: Array<{
      id: string;
      name: string;
      teamCount: number;
      schedulesGames: boolean;
      setupDone: boolean;
      ownPlan: PlanRecord | null;
      appliedTier: PlanTier;
    }>;
    admins: Array<{ userId: string; name: string }>;
    plan: { organization: PlanRecord | null; singleLeagueId: string | null; needsOrganizationPlan: boolean };
  }>
> {
  const access = await authorizePlatformAdmin(db, actorUserId);
  if (!access.ok) return access;

  try {
    const { data: organization, error } = await db
      .from('organizations')
      .select('id, name, state_code, auto_created')
      .eq('id', organizationId)
      .maybeSingle();
    if (error) throw new ReadFailure(error);
    if (!organization) return serviceError('not_found', 'Organization not found.');

    const [leagues, staff] = await Promise.all([
      readAll<{ id: string; name: string; schedules_games: boolean; setup_completed_at: string | null }>((from, to) =>
        db
          .from('leagues')
          .select('id, name, schedules_games, setup_completed_at')
          .eq('organization_id', organizationId)
          .order('name')
          .order('id')
          .range(from, to),
      ),
      readAll<{ user_id: string }>((from, to) =>
        db
          .from('organization_staff')
          .select('user_id')
          .eq('organization_id', organizationId)
          .eq('is_active', true)
          .order('id')
          .range(from, to),
      ),
    ]);
    const leagueIds = leagues.map((league) => league.id);
    const [members, profiles, organizationPlan, leaguePlans] = await Promise.all([
      readByIds<{ league_id: string }>(leagueIds, (chunk, from, to) =>
        db.from('league_members').select('league_id').in('league_id', chunk).eq('is_active', true).order('id').range(from, to),
      ),
      readProfiles(db, staff.map((row) => row.user_id)),
      readOrganizationPlan(db, organizationId),
      readByIds<{ league_id: string } & PlanRow>(leagueIds, (chunk, from, to) =>
        db
          .from('subscriptions')
          .select(`league_id, ${PLAN_COLUMNS}`)
          .in('league_id', chunk)
          .in('status', OPEN_PLAN_STATUSES)
          .order('id')
          .range(from, to),
      ),
    ]);
    const ownPlans = new Map<string, PlanRecord>(
      leaguePlans.map((row) => [row.league_id, toPlanRecord(row)]),
    );
    const teamCounts = new Map<string, number>();
    for (const member of members) teamCounts.set(member.league_id, (teamCounts.get(member.league_id) ?? 0) + 1);

    const org = organization as { id: string; name: string; state_code: string | null; auto_created: boolean };
    return serviceOk({
      organization: { id: org.id, name: org.name, stateCode: org.state_code, autoCreated: org.auto_created },
      leagues: leagues.map((league) => ({
        id: league.id,
        name: league.name,
        teamCount: teamCounts.get(league.id) ?? 0,
        schedulesGames: league.schedules_games,
        setupDone: league.setup_completed_at !== null,
        ownPlan: ownPlans.get(league.id) ?? null,
        appliedTier: appliedLeagueTier(ownPlans.get(league.id) ?? null, organizationPlan),
      })),
      admins: staff.map((row) => ({ userId: row.user_id, name: nameOf(profiles.get(row.user_id) as never) })),
      plan: {
        organization: organizationPlan,
        singleLeagueId: leagues.length === 1 ? leagues[0].id : null,
        needsOrganizationPlan: needsOrganizationPlan(
          leagues.length,
          organizationPlan,
          leagues.map((league) => ownPlans.get(league.id) ?? null),
        ),
      },
    });
  } catch (error) {
    return failed('loadOrganizationDetail', `organization=${organizationId}`, actorUserId, error);
  }
}

/** The league when it belongs to the organization, null otherwise. Throws on a query error. */
async function readLeagueInOrganization(db: SupabaseClient, organizationId: string, leagueId: string) {
  const { data, error } = await db
    .from('leagues')
    .select('id, name, schedules_games')
    .eq('id', leagueId)
    .eq('organization_id', organizationId)
    .maybeSingle();
  if (error) throw new ReadFailure(error);
  return data as { id: string; name: string; schedules_games: boolean } | null;
}

export async function loadLeagueInOrganization(
  db: SupabaseClient,
  actorUserId: string,
  organizationId: string,
  leagueId: string,
): Promise<
  ServiceResult<{
    league: { id: string; name: string; schedulesGames: boolean };
    teams: Array<{ kind: 'team' | 'league_roster'; id: string; name: string; playerCount: number }>;
    plan: { own: PlanRecord | null; organization: PlanRecord | null; appliedTier: PlanTier; singleLeague: boolean };
  }>
> {
  const access = await authorizePlatformAdmin(db, actorUserId);
  if (!access.ok) return access;

  try {
    const league = await readLeagueInOrganization(db, organizationId, leagueId);
    if (!league) return serviceError('not_found', 'League not found.');

    const members = await readAll<{ team_id: string | null; opponent_team_id: string | null }>((from, to) =>
      db
        .from('league_members')
        .select('team_id, opponent_team_id')
        .eq('league_id', leagueId)
        .eq('is_active', true)
        .order('id')
        .range(from, to),
    );
    const teamIds = members.map((member) => member.team_id).filter((id): id is string => id !== null);
    const rosterIds = members.map((member) => member.opponent_team_id).filter((id): id is string => id !== null);

    const [teams, memberships, opponentTeams, opponentPlayers] = await Promise.all([
      readByIds<{ id: string; name: string }>(teamIds, (chunk, from, to) =>
        db.from('teams').select('id, name').in('id', chunk).order('id').range(from, to),
      ),
      readByIds<{ team_id: string }>(teamIds, (chunk, from, to) =>
        db.from('player_team_memberships').select('team_id').in('team_id', chunk).eq('is_active', true).order('id').range(from, to),
      ),
      readByIds<{ id: string; name: string }>(rosterIds, (chunk, from, to) =>
        db.from('opponent_teams').select('id, name').in('id', chunk).order('id').range(from, to),
      ),
      readByIds<{ opponent_team_id: string }>(rosterIds, (chunk, from, to) =>
        db
          .from('opponent_players')
          .select('opponent_team_id')
          .in('opponent_team_id', chunk)
          .eq('is_active', true)
          .order('id')
          .range(from, to),
      ),
    ]);
    const countBy = <K extends string>(rows: Array<Record<K, string>>, key: K) => {
      const counts = new Map<string, number>();
      for (const row of rows) counts.set(row[key], (counts.get(row[key]) ?? 0) + 1);
      return counts;
    };
    const memberCounts = countBy(memberships, 'team_id');
    const rosterCounts = countBy(opponentPlayers, 'opponent_team_id');

    const lines = [
      ...teams.map((team) => ({ kind: 'team' as const, id: team.id, name: team.name, playerCount: memberCounts.get(team.id) ?? 0 })),
      ...opponentTeams.map((team) => ({
        kind: 'league_roster' as const,
        id: team.id,
        name: team.name,
        playerCount: rosterCounts.get(team.id) ?? 0,
      })),
    ].sort((a, b) => a.name.localeCompare(b.name));

    const [ownPlan, organizationPlan, leagueCount] = await Promise.all([
      readLeaguePlan(db, leagueId),
      readOrganizationPlan(db, organizationId),
      countOrganizationLeagues(db, organizationId),
    ]);

    return serviceOk({
      league: { id: league.id, name: league.name, schedulesGames: league.schedules_games },
      teams: lines,
      plan: {
        own: ownPlan,
        organization: organizationPlan,
        appliedTier: appliedLeagueTier(ownPlan, organizationPlan),
        singleLeague: leagueCount === 1,
      },
    });
  } catch (error) {
    return failed('loadLeagueInOrganization', `organization=${organizationId} league=${leagueId}`, actorUserId, error);
  }
}

async function isActiveLeagueMember(db: SupabaseClient, leagueId: string, column: 'team_id' | 'opponent_team_id', id: string) {
  const { data, error } = await db
    .from('league_members')
    .select('id')
    .eq('league_id', leagueId)
    .eq(column, id)
    .eq('is_active', true)
    .limit(1);
  if (error) throw new ReadFailure(error);
  return ((data ?? []) as unknown[]).length > 0;
}

/** Whether the team is an active member of any league. */
async function isInActiveLeague(db: SupabaseClient, teamId: string) {
  const { data, error } = await db.from('league_members').select('id').eq('team_id', teamId).eq('is_active', true).limit(1);
  if (error) throw new ReadFailure(error);
  return ((data ?? []) as unknown[]).length > 0;
}

export async function loadTeamDetail(
  db: SupabaseClient,
  actorUserId: string,
  teamId: string,
  scope: { organizationId: string; leagueId: string } | 'independent',
): Promise<
  ServiceResult<{
    team: { id: string; name: string };
    roster: Array<{ playerId: string; name: string; jerseyNumber: string | null; isPro: boolean }>;
    staff: Array<{ userId: string; name: string; role: string }>;
  }>
> {
  const access = await authorizePlatformAdmin(db, actorUserId);
  if (!access.ok) return access;

  const subject = `team=${teamId}`;
  try {
    if (scope === 'independent') {
      if (await isInActiveLeague(db, teamId)) return serviceError('not_found', 'Team not found.');
    } else {
      const league = await readLeagueInOrganization(db, scope.organizationId, scope.leagueId);
      if (!league || !(await isActiveLeagueMember(db, scope.leagueId, 'team_id', teamId))) {
        return serviceError('not_found', 'Team not found.');
      }
    }
    const { data: team, error } = await db.from('teams').select('id, name').eq('id', teamId).maybeSingle();
    if (error) throw new ReadFailure(error);
    if (!team) return serviceError('not_found', 'Team not found.');

    const [memberships, staffRows] = await Promise.all([
      readAll<{ player_id: string; jersey_number: number | null }>((from, to) =>
        db
          .from('player_team_memberships')
          .select('player_id, jersey_number')
          .eq('team_id', teamId)
          .eq('is_active', true)
          .order('id')
          .range(from, to),
      ),
      readAll<{ user_id: string; role: string }>((from, to) =>
        db
          .from('team_members')
          .select('user_id, role')
          .eq('team_id', teamId)
          .eq('is_active', true)
          .order('id')
          .range(from, to),
      ),
    ]);
    const staff = staffRows.filter((row) => !NOT_STAFF_ROLES.includes(row.role));
    const [players, profiles] = await Promise.all([
      readByIds<{ id: string; first_name: string; last_name: string; user_id: string | null }>(
        memberships.map((row) => row.player_id),
        (chunk, from, to) =>
          db.from('players').select('id, first_name, last_name, user_id').in('id', chunk).order('id').range(from, to),
      ),
      readProfiles(db, staff.map((row) => row.user_id)),
    ]);
    const proUserIds = await readProUserIds(
      db,
      players.map((player) => player.user_id).filter((id): id is string => id !== null),
    );
    const playersById = new Map(players.map((player) => [player.id, player]));

    const roster = memberships
      .flatMap((row) => {
        const player = playersById.get(row.player_id);
        if (!player) return [];
        return [
          {
            playerId: player.id,
            name: `${player.first_name} ${player.last_name}`.trim(),
            jerseyNumber: row.jersey_number === null ? null : String(row.jersey_number),
            isPro: player.user_id !== null && proUserIds.has(player.user_id),
            lastName: player.last_name,
            firstName: player.first_name,
          },
        ];
      })
      .sort((a, b) => a.lastName.localeCompare(b.lastName) || a.firstName.localeCompare(b.firstName))
      .map(({ lastName: _lastName, firstName: _firstName, ...line }) => line);

    return serviceOk({
      team: { id: (team as { id: string }).id, name: (team as { name: string }).name },
      roster,
      staff: staff.map((row) => ({ userId: row.user_id, name: nameOf(profiles.get(row.user_id) as never), role: row.role })),
    });
  } catch (error) {
    return failed('loadTeamDetail', subject, actorUserId, error);
  }
}

export async function loadLeagueRoster(
  db: SupabaseClient,
  actorUserId: string,
  organizationId: string,
  leagueId: string,
  opponentTeamId: string,
): Promise<
  ServiceResult<{ team: { id: string; name: string }; roster: Array<{ id: string; name: string; jerseyNumber: string | null }> }>
> {
  const access = await authorizePlatformAdmin(db, actorUserId);
  if (!access.ok) return access;

  try {
    const league = await readLeagueInOrganization(db, organizationId, leagueId);
    if (!league || !(await isActiveLeagueMember(db, leagueId, 'opponent_team_id', opponentTeamId))) {
      return serviceError('not_found', 'Team not found.');
    }
    // Any opponent team that is an active member of the league, as the league
    // page lists them, not only one the league owns.
    const { data: team, error } = await db.from('opponent_teams').select('id, name').eq('id', opponentTeamId).maybeSingle();
    if (error) throw new ReadFailure(error);
    if (!team) return serviceError('not_found', 'Team not found.');

    const players = await readAll<{ id: string; first_name: string; last_name: string; jersey_number: string | null }>((from, to) =>
      db
        .from('opponent_players')
        .select('id, first_name, last_name, jersey_number')
        .eq('opponent_team_id', opponentTeamId)
        .eq('is_active', true)
        .order('last_name')
        .order('first_name')
        .order('id')
        .range(from, to),
    );
    return serviceOk({
      team: { id: (team as { id: string }).id, name: (team as { name: string }).name },
      roster: players.map((player) => ({
        id: player.id,
        name: `${player.first_name} ${player.last_name}`.trim(),
        jerseyNumber: player.jersey_number,
      })),
    });
  } catch (error) {
    return failed('loadLeagueRoster', `organization=${organizationId} league=${leagueId} opponentTeam=${opponentTeamId}`, actorUserId, error);
  }
}

export async function listOrganizationPlayers(
  db: SupabaseClient,
  actorUserId: string,
  input: { organizationId: string; leagueId?: string; status?: 'assigned' | 'unassigned'; search?: string; page?: number },
): Promise<ServiceResult<{ rows: PlayerAssignmentRow[]; total: number; page: number; pageSize: 100 }>> {
  const access = await authorizePlatformAdmin(db, actorUserId);
  if (!access.ok) return access;

  const page = Math.max(1, Math.floor(input.page ?? 1));
  try {
    const leagues = await readAll<LeagueRef>((from, to) =>
      db.from('leagues').select('id, name').eq('organization_id', input.organizationId).order('id').range(from, to),
    );
    const assignmentInput = await readAssignmentInput(db, leagues);
    const needle = input.search?.trim().toLowerCase();

    const matching = buildPlayerAssignments(assignmentInput).filter(
      (row) =>
        (!input.leagueId || row.leagueId === input.leagueId) &&
        (!input.status || (input.status === 'assigned') === (row.teamId !== null)) &&
        (!needle || row.name.toLowerCase().includes(needle)),
    );
    // A page past the end (an old link, a narrower filter) shows the last page.
    const shownPage = Math.min(page, Math.max(1, Math.ceil(matching.length / PLAYER_PAGE_SIZE)));
    const start = (shownPage - 1) * PLAYER_PAGE_SIZE;
    return serviceOk({
      rows: matching.slice(start, start + PLAYER_PAGE_SIZE),
      total: matching.length,
      page: shownPage,
      pageSize: PLAYER_PAGE_SIZE,
    });
  } catch (error) {
    return failed('listOrganizationPlayers', `organization=${input.organizationId}`, actorUserId, error);
  }
}

export async function listIndependentTeams(
  db: SupabaseClient,
  actorUserId: string,
): Promise<ServiceResult<Array<{ id: string; name: string; organization: string | null; memberCount: number }>>> {
  const access = await authorizePlatformAdmin(db, actorUserId);
  if (!access.ok) return access;

  try {
    const [teams, leagueMembers, teamMembers] = await Promise.all([
      readAll<{ id: string; name: string; organization: string | null }>((from, to) =>
        db.from('teams').select('id, name, organization').order('name').order('id').range(from, to),
      ),
      readAll<{ team_id: string }>((from, to) =>
        db.from('league_members').select('team_id').eq('is_active', true).not('team_id', 'is', null).order('id').range(from, to),
      ),
      readAll<{ team_id: string }>((from, to) =>
        db.from('team_members').select('team_id').eq('is_active', true).order('id').range(from, to),
      ),
    ]);
    const inLeague = new Set(leagueMembers.map((member) => member.team_id));
    const memberCounts = new Map<string, number>();
    for (const member of teamMembers) memberCounts.set(member.team_id, (memberCounts.get(member.team_id) ?? 0) + 1);

    return serviceOk(
      teams
        .filter((team) => !inLeague.has(team.id))
        .map((team) => ({ id: team.id, name: team.name, organization: team.organization, memberCount: memberCounts.get(team.id) ?? 0 })),
    );
  } catch (error) {
    return failed('listIndependentTeams', '', actorUserId, error);
  }
}
