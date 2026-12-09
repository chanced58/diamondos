import type { SupabaseClient } from '@supabase/supabase-js';
import { serviceError, serviceOk, type ServiceResult } from '../result';

/**
 * The teams and players a league knows, shared by the historical import (which
 * matches source teams and players to them) and League Admin → Awards (which
 * picks winners from them).
 */

const GENERIC_FAILURE = 'Something went wrong. Please try again.';
const LINK_PAGE_SIZE = 1000;
const ID_CHUNK = 200;

/**
 * A team of the league: an app team (`kind: 'team'`) or a league-owned
 * opponent team (`kind: 'opponent'`), a league member or a historical team.
 */
export interface KnownLeagueTeam {
  id: string;
  name: string;
  kind: 'team' | 'opponent';
}

export interface KnownLeagueTeamLists {
  /** The league's `league_members` teams, active or not, by name. */
  teams: KnownLeagueTeam[];
  /** Its historical teams (`opponent_teams.is_historical`) that aren't members. Roster records are never listed. */
  historicalTeams: KnownLeagueTeam[];
  /** App teams whose league membership is active: only their rosters count (the database's rule). */
  activeAppTeamIds: Set<string>;
}

export interface KnownLeaguePlayer {
  playerId: string;
  firstName: string;
  lastName: string;
  jerseyNumber: number | null;
  onRoster: boolean;
  /** The active member app team whose roster they are on, if any. */
  teamId: string | null;
  teamName: string | null;
  /** Known only from the league's imports. */
  importedOnly: boolean;
}

type PlayerRef = { id: string; first_name: string | null; last_name: string | null; jersey_number: number | null };

function toKnownPlayer(ref: PlayerRef): Omit<KnownLeaguePlayer, 'teamId' | 'teamName' | 'importedOnly'> {
  return {
    playerId: ref.id,
    firstName: ref.first_name ?? '',
    lastName: ref.last_name ?? '',
    jerseyNumber: ref.jersey_number,
    onRoster: false,
  };
}

export async function loadKnownLeagueTeams(
  db: SupabaseClient,
  leagueId: string,
): Promise<ServiceResult<KnownLeagueTeamLists>> {
  const [membersResult, opponentsResult] = await Promise.all([
    db
      .from('league_members')
      .select('team_id, opponent_team_id, is_active, teams(id, name), opponent_teams(id, name)')
      .eq('league_id', leagueId),
    db.from('opponent_teams').select('id, name, is_historical, linked_team_id').eq('league_id', leagueId).order('name'),
  ]);
  const failure = membersResult.error ?? opponentsResult.error;
  if (failure) {
    console.error(`[known-league-players] league teams read failed league=${leagueId}:`, failure);
    return serviceError('failed', GENERIC_FAILURE);
  }
  type TeamRef = { id: string; name: string };
  type MemberRow = {
    is_active?: boolean;
    teams: TeamRef | TeamRef[] | null;
    opponent_teams: TeamRef | TeamRef[] | null;
  };
  const one = (ref: TeamRef | TeamRef[] | null) => (Array.isArray(ref) ? ref[0] : ref) ?? null;
  const teams: KnownLeagueTeam[] = [];
  const activeAppTeamIds = new Set<string>();
  for (const row of (membersResult.data ?? []) as MemberRow[]) {
    const team = one(row.teams);
    if (team) {
      teams.push({ id: team.id, name: team.name, kind: 'team' });
      if (row.is_active !== false) activeAppTeamIds.add(team.id);
    }
    const opponent = one(row.opponent_teams);
    if (opponent) teams.push({ id: opponent.id, name: opponent.name, kind: 'opponent' });
  }
  teams.sort((a, b) => a.name.localeCompare(b.name));
  const memberIds = new Set(teams.map((t) => t.id));
  type OpponentRow = TeamRef & { is_historical: boolean; linked_team_id: string | null };
  const historicalTeams = ((opponentsResult.data ?? []) as OpponentRow[])
    .filter((t) => t.is_historical && !t.linked_team_id && !memberIds.has(t.id))
    .map((t): KnownLeagueTeam => ({ id: t.id, name: t.name, kind: 'opponent' }));
  return serviceOk({ teams, historicalTeams, activeAppTeamIds });
}

type GuestFlaggedRef = PlayerRef & { is_guest_only?: boolean | null };

function oneRef<T>(ref: T | T[] | null | undefined): T | null {
  return (Array.isArray(ref) ? ref[0] : ref) ?? null;
}

/**
 * Every row of a list read, paging with `.range` (the read must order by a
 * unique column so no row is skipped or repeated).
 */
async function readPages<T>(
  read: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>,
  what: string,
): Promise<ServiceResult<T[]>> {
  const rows: T[] = [];
  for (let from = 0; ; from += LINK_PAGE_SIZE) {
    const { data, error } = await read(from, from + LINK_PAGE_SIZE - 1);
    if (error) {
      console.error(`[known-league-players] ${what} read failed:`, error);
      return serviceError('failed', GENERIC_FAILURE);
    }
    const page = (Array.isArray(data) ? data : []) as T[];
    rows.push(...page);
    if (page.length < LINK_PAGE_SIZE) return serviceOk(rows);
  }
}

/** Every distinct non-null `player_id` a paged read returns. */
async function readPlayerIds(
  read: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>,
  what: string,
): Promise<ServiceResult<Set<string>>> {
  const rows = await readPages<{ player_id: string | null }>(read, what);
  if (!rows.ok) return rows;
  return serviceOk(new Set(rows.data.flatMap((row) => (row.player_id ? [row.player_id] : []))));
}

/**
 * Every player a source player may be matched to across the league, the same
 * set the commit function accepts: the league's `league_players`, players on
 * the active roster of an active member app team, and players the league's
 * imports know (linked under `externalIdService`, when given, or on its
 * imported stat rows).
 * Guest-only identities are left out.
 */
export async function loadKnownLeaguePlayers(
  db: SupabaseClient,
  leagueId: string,
  externalIdService: string | null,
): Promise<ServiceResult<Map<string, KnownLeaguePlayer>>> {
  const teamsResult = await loadKnownLeagueTeams(db, leagueId);
  if (!teamsResult.ok) return teamsResult;
  const teamNames = new Map(teamsResult.data.teams.filter((t) => t.kind === 'team').map((t) => [t.id, t.name]));
  const byId = new Map<string, KnownLeaguePlayer>();
  const add = (ref: GuestFlaggedRef, teamId: string | null, importedOnly: boolean) => {
    if (ref.is_guest_only) return;
    const teamName = teamId ? (teamNames.get(teamId) ?? null) : null;
    const existing = byId.get(ref.id);
    if (existing) {
      if (!existing.teamId && teamId) {
        existing.teamId = teamId;
        existing.teamName = teamName;
      }
      existing.importedOnly &&= importedOnly;
      return;
    }
    byId.set(ref.id, { ...toKnownPlayer(ref), teamId, teamName, importedOnly });
  };
  const refColumns = 'players(id, first_name, last_name, jersey_number, is_guest_only)';

  type RefRow = { team_id?: string | null; players: GuestFlaggedRef | GuestFlaggedRef[] | null };
  const activeTeamIds = Array.from(teamsResult.data.activeAppTeamIds);
  if (activeTeamIds.length > 0) {
    const rosters = await readPages<RefRow>(
      (from, to) =>
        db
          .from('player_team_memberships')
          .select(`team_id, player_id, ${refColumns}`)
          .in('team_id', activeTeamIds)
          .eq('is_active', true)
          .order('id')
          .range(from, to),
      `league rosters league=${leagueId}`,
    );
    if (!rosters.ok) return rosters;
    const rows = rosters.data.sort((a, b) =>
      (teamNames.get(a.team_id ?? '') ?? '').localeCompare(teamNames.get(b.team_id ?? '') ?? ''),
    );
    for (const row of rows) {
      const ref = oneRef(row.players);
      if (ref) add(ref, row.team_id ?? null, false);
    }
  }

  const registered = await readPages<RefRow>(
    (from, to) =>
      db
        .from('league_players')
        .select(`player_id, ${refColumns}`)
        .eq('league_id', leagueId)
        .order('player_id')
        .range(from, to),
    `league players league=${leagueId}`,
  );
  if (!registered.ok) return registered;
  for (const row of registered.data) {
    const ref = oneRef(row.players);
    if (ref) add(ref, null, false);
  }

  const [imported, linked] = await Promise.all([
    readPlayerIds(
      (from, to) =>
        db
          .from('historical_player_game_stats')
          .select('player_id')
          .eq('league_id', leagueId)
          .not('player_id', 'is', null)
          .order('player_id')
          .range(from, to),
      `imported league players league=${leagueId}`,
    ),
    externalIdService === null
      ? Promise.resolve(serviceOk(new Set<string>()))
      : readPlayerIds(
          (from, to) =>
            db
              .from('player_external_ids')
              .select('player_id')
              .eq('service', externalIdService)
              .order('player_id')
              .range(from, to),
          `linked league players service=${externalIdService}`,
        ),
  ]);
  if (!imported.ok) return imported;
  if (!linked.ok) return linked;
  const unknown = Array.from(new Set([...imported.data, ...linked.data])).filter((id) => !byId.has(id));
  for (let i = 0; i < unknown.length; i += ID_CHUNK) {
    const { data, error } = await db
      .from('players')
      .select('id, first_name, last_name, jersey_number, is_guest_only')
      .in('id', unknown.slice(i, i + ID_CHUNK));
    if (error) {
      console.error(`[known-league-players] imported league players read failed league=${leagueId}:`, error);
      return serviceError('failed', GENERIC_FAILURE);
    }
    for (const ref of (data ?? []) as GuestFlaggedRef[]) add(ref, null, true);
  }
  return serviceOk(byId);
}
