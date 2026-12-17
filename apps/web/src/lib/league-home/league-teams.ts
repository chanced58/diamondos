import type { Database } from '@baseball/database';
import type { SupabaseClient } from '@supabase/supabase-js';

/** PostgREST caps each response (max_rows = 1000), so page until a short page. */
const PAGE = 1000;

export type LeagueTeamKind = 'team' | 'opponent_team';

export interface LeagueTeam {
  id: string;
  kind: LeagueTeamKind;
  name: string;
  logoUrl: string | null;
  divisionId: string | null;
  isActiveMember: boolean;
}

interface MemberRow {
  team_id: string | null;
  opponent_team_id: string | null;
  division_id: string | null;
  is_active: boolean;
}
interface NamedTeam {
  id: string;
  name: string;
  logo_url: string | null;
}
interface SnapshotTeamRow {
  team_id: string | null;
  opponent_team_id: string | null;
  team_name: string | null;
}

/**
 * A league's teams: an app team or league-owned team that is an active member, or that has
 * any snapshot row in the league. Historical teams and roster records are never included.
 */
export function buildLeagueTeams(input: {
  members: MemberRow[];
  appTeams: NamedTeam[];
  leagueOwnedTeams: NamedTeam[];
  snapshotTeams: SnapshotTeamRow[];
}): LeagueTeam[] {
  const appById = new Map(input.appTeams.map((t) => [t.id, t]));
  const ownedById = new Map(input.leagueOwnedTeams.map((t) => [t.id, t]));
  const teams = new Map<string, LeagueTeam>();
  const snapshotNames = new Map<string, string>();

  for (const row of input.snapshotTeams) {
    const id = row.team_id ?? row.opponent_team_id;
    if (id && row.team_name && !snapshotNames.has(id)) snapshotNames.set(id, row.team_name);
  }

  const add = (id: string, kind: LeagueTeamKind, member: MemberRow | undefined) => {
    const source = kind === 'team' ? appById.get(id) : ownedById.get(id);
    if (kind === 'opponent_team' && !source) return; // not league-owned
    const existing = teams.get(id);
    teams.set(id, {
      id,
      kind,
      name: source?.name ?? snapshotNames.get(id) ?? existing?.name ?? '',
      logoUrl: source?.logo_url ?? null,
      divisionId: member?.division_id ?? existing?.divisionId ?? null,
      isActiveMember: member?.is_active ?? existing?.isActiveMember ?? false,
    });
  };

  const memberFor = new Map<string, MemberRow>();
  for (const m of input.members) {
    const id = m.team_id ?? m.opponent_team_id;
    if (!id) continue;
    // an active row wins over an inactive one for the same team
    const prior = memberFor.get(id);
    if (!prior || (m.is_active && !prior.is_active)) memberFor.set(id, m);
  }

  for (const [id, m] of memberFor) {
    const kind: LeagueTeamKind = m.team_id ? 'team' : 'opponent_team';
    if (m.is_active || snapshotNames.has(id)) add(id, kind, m);
  }
  for (const row of input.snapshotTeams) {
    if (row.team_id) add(row.team_id, 'team', memberFor.get(row.team_id));
    else if (row.opponent_team_id) add(row.opponent_team_id, 'opponent_team', memberFor.get(row.opponent_team_id));
  }

  return [...teams.values()].sort((a, b) =>
    a.name.toLowerCase().localeCompare(b.name.toLowerCase()),
  );
}

/**
 * Teams section: teams with a standings row in the season, plus active members when it is the
 * current season. A team is grouped under its season row's division (as its team page and the
 * standings show it; none when that row has none), else its member division. `seasonDivisions` maps each standings row's
 * team id to that row's `division_id`.
 */
export function teamsForSeason(
  teams: LeagueTeam[],
  seasonDivisions: ReadonlyMap<string, string | null>,
  isCurrentSeason: boolean,
): LeagueTeam[] {
  return teams
    .filter((t) => seasonDivisions.has(t.id) || (isCurrentSeason && t.isActiveMember))
    .map((t) => ({ ...t, divisionId: seasonDivisions.has(t.id) ? (seasonDivisions.get(t.id) ?? null) : t.divisionId }));
}

/** The id to link a snapshot or game row to, or null (historical teams, roster records, unknown ids). */
export function linkableTeamId(
  row: { team_id: string | null; opponent_team_id: string | null },
  leagueOwnedIds: ReadonlySet<string>,
): string | null {
  if (row.team_id) return row.team_id;
  if (row.opponent_team_id && leagueOwnedIds.has(row.opponent_team_id)) return row.opponent_team_id;
  return null;
}

export function leagueOwnedIdSet(teams: LeagueTeam[]): Set<string> {
  return new Set(teams.filter((t) => t.kind === 'opponent_team').map((t) => t.id));
}

type Db = SupabaseClient<Database>;

function fail(leagueId: string, what: string, error: { message: string }): never {
  throw new Error(`League teams: could not read ${what} for league ${leagueId}: ${error.message}`);
}

/** Distinct team ids (with a name) on a league's snapshot rows, any season or source, paged past the row cap. */
async function loadSnapshotTeams(
  db: Db,
  leagueId: string,
  table: 'league_standings_snapshot' | 'league_team_stat_snapshot',
): Promise<SnapshotTeamRow[]> {
  const seen = new Map<string, SnapshotTeamRow>();
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db
      .from(table)
      .select('team_id, opponent_team_id, team_name')
      .eq('league_id', leagueId)
      .order('season')
      .order('source')
      .order('team_id')
      .order('opponent_team_id')
      .range(from, from + PAGE - 1);
    if (error) fail(leagueId, table, error);
    for (const row of data ?? []) {
      const id = row.team_id ?? row.opponent_team_id;
      if (id && !seen.has(id)) seen.set(id, row);
    }
    if (!data || data.length < PAGE) break;
  }
  return [...seen.values()];
}

/** Service-role read of everything buildLeagueTeams needs, for one league. Throws on a read failure. */
export async function loadLeagueTeams(db: Db, leagueId: string): Promise<LeagueTeam[]> {
  const [membersRes, ownedRes, standings, teamStats] = await Promise.all([
    db
      .from('league_members')
      .select('team_id, opponent_team_id, division_id, is_active')
      .eq('league_id', leagueId),
    db
      .from('opponent_teams')
      .select('id, name, logo_url')
      .eq('league_id', leagueId)
      .is('linked_team_id', null)
      .eq('is_historical', false),
    loadSnapshotTeams(db, leagueId, 'league_standings_snapshot'),
    loadSnapshotTeams(db, leagueId, 'league_team_stat_snapshot'),
  ]);
  if (membersRes.error) fail(leagueId, 'members', membersRes.error);
  if (ownedRes.error) fail(leagueId, 'league-owned teams', ownedRes.error);

  const members = membersRes.data ?? [];
  const snapshotTeams = [...standings, ...teamStats];
  const appIds = [
    ...new Set(
      [...members.map((m) => m.team_id), ...snapshotTeams.map((s) => s.team_id)].filter(
        (id): id is string => !!id,
      ),
    ),
  ];

  const appTeams: NamedTeam[] = [];
  for (let i = 0; i < appIds.length; i += 200) {
    const { data, error } = await db
      .from('teams')
      .select('id, name, logo_url')
      .in('id', appIds.slice(i, i + 200));
    if (error) fail(leagueId, 'teams', error);
    appTeams.push(...(data ?? []));
  }

  return buildLeagueTeams({
    members,
    appTeams,
    leagueOwnedTeams: ownedRes.data ?? [],
    snapshotTeams,
  });
}

/** Active members only, for several leagues at once (organization home). Throws on a read failure. */
export async function loadActiveLeagueTeamsByLeague(
  db: Db,
  leagueIds: string[],
): Promise<Map<string, LeagueTeam[]>> {
  const result = new Map<string, LeagueTeam[]>(leagueIds.map((id) => [id, []]));
  if (leagueIds.length === 0) return result;
  const label = leagueIds.join(',');

  const members: Array<MemberRow & { league_id: string }> = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db
      .from('league_members')
      .select('league_id, team_id, opponent_team_id, division_id, is_active')
      .in('league_id', leagueIds)
      .eq('is_active', true)
      .order('id')
      .range(from, from + PAGE - 1);
    if (error) fail(label, 'members', error);
    members.push(...(data ?? []));
    if (!data || data.length < PAGE) break;
  }

  const appIds = [...new Set(members.map((m) => m.team_id).filter((id): id is string => !!id))];
  const oppIds = [...new Set(members.map((m) => m.opponent_team_id).filter((id): id is string => !!id))];

  const appTeams: NamedTeam[] = [];
  for (let i = 0; i < appIds.length; i += 200) {
    const { data, error } = await db.from('teams').select('id, name, logo_url').in('id', appIds.slice(i, i + 200));
    if (error) fail(label, 'teams', error);
    appTeams.push(...(data ?? []));
  }
  const owned: Array<NamedTeam & { league_id: string | null }> = [];
  for (let i = 0; i < oppIds.length; i += 200) {
    const { data, error } = await db
      .from('opponent_teams')
      .select('id, name, logo_url, league_id')
      .in('id', oppIds.slice(i, i + 200))
      .is('linked_team_id', null)
      .eq('is_historical', false);
    if (error) fail(label, 'league-owned teams', error);
    owned.push(...(data ?? []));
  }

  for (const leagueId of leagueIds) {
    const leagueMembers = members.filter((m) => m.league_id === leagueId);
    result.set(
      leagueId,
      buildLeagueTeams({
        members: leagueMembers,
        appTeams,
        leagueOwnedTeams: owned.filter((o) => o.league_id === leagueId),
        snapshotTeams: [],
      }),
    );
  }
  return result;
}
