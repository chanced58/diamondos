import type { SupabaseClient } from '@supabase/supabase-js';
import { Feature, type DevelopmentPlayer } from '@baseball/shared';
import { reportError } from '@/lib/errors/report-error';
import { loadFeatures } from '@/lib/features/effective-features';
import { serviceError, serviceOk, type ServiceResult } from '../result';

interface PlayerRow {
  id: string;
  team_id: string;
  first_name: string;
  last_name: string;
}

const PLAYER_COLUMNS = 'id, team_id, first_name, last_name';

class QueryFailure extends Error {
  constructor(readonly step: string, readonly cause: unknown) {
    super(`development players ${step} failed`);
  }
}

async function loadOwnRows(db: SupabaseClient, actorUserId: string): Promise<PlayerRow[]> {
  const { data, error } = await db.from('players').select(PLAYER_COLUMNS).eq('user_id', actorUserId).eq('is_active', true);
  if (error) throw new QueryFailure('own player lookup', error);
  return (data ?? []) as PlayerRow[];
}

async function loadChildRows(db: SupabaseClient, actorUserId: string): Promise<PlayerRow[]> {
  const { data: links, error } = await db.from('parent_player_links').select('player_id').eq('parent_user_id', actorUserId);
  if (error) throw new QueryFailure('parent link lookup', error);
  const childIds = ((links ?? []) as Array<{ player_id: string }>).map((link) => link.player_id);
  if (childIds.length === 0) return [];

  const { data: players, error: playersError } = await db
    .from('players')
    .select(PLAYER_COLUMNS)
    .in('id', childIds)
    .eq('is_active', true);
  if (playersError) throw new QueryFailure('child lookup', playersError);
  return (players ?? []) as PlayerRow[];
}

/** Rows with an active membership on their own team, as `canActForPlayerLogin` counts "active". */
async function withActiveMembership(db: SupabaseClient, rows: PlayerRow[]): Promise<PlayerRow[]> {
  if (rows.length === 0) return [];
  const { data, error } = await db
    .from('player_team_memberships')
    .select('player_id, team_id')
    .in('player_id', rows.map((row) => row.id))
    .eq('is_active', true);
  if (error) throw new QueryFailure('membership lookup', error);
  const active = new Set(((data ?? []) as Array<{ player_id: string; team_id: string }>).map((m) => `${m.player_id}:${m.team_id}`));
  return rows.filter((row) => active.has(`${row.id}:${row.team_id}`));
}

async function loadActorTeamIds(db: SupabaseClient, actorUserId: string, teamIds: string[]): Promise<Set<string>> {
  const { data, error } = await db
    .from('team_members')
    .select('team_id')
    .eq('user_id', actorUserId)
    .eq('is_active', true)
    .in('team_id', teamIds);
  if (error) throw new QueryFailure('team membership lookup', error);
  return new Set(((data ?? []) as Array<{ team_id: string }>).map((row) => row.team_id));
}

async function loadTeamNames(db: SupabaseClient, teamIds: string[]): Promise<Map<string, string>> {
  const { data, error } = await db.from('teams').select('id, name').in('id', teamIds);
  if (error) throw new QueryFailure('team lookup', error);
  return new Map(((data ?? []) as Array<{ id: string; name: string }>).map((team) => [team.id, team.name]));
}

/**
 * The players whose goals and notes the actor may open from the app's Development entry: their own active
 * roster rows (`self`) and each linked child's (`child`), on teams where the actor is an active member and
 * the row has an active membership, and whose plan includes goals and notes. Sorted by team name, last name,
 * first name.
 */
export async function listDevelopmentPlayers(
  db: SupabaseClient,
  actorUserId: string,
): Promise<ServiceResult<{ players: DevelopmentPlayer[] }>> {
  try {
    const own = await withActiveMembership(db, await loadOwnRows(db, actorUserId));
    const ownIds = new Set(own.map((row) => row.id));
    const children = (await withActiveMembership(db, await loadChildRows(db, actorUserId))).filter((row) => !ownIds.has(row.id));
    const candidates = [
      ...own.map((row) => ({ row, relation: 'self' as const })),
      ...children.map((row) => ({ row, relation: 'child' as const })),
    ];
    if (candidates.length === 0) return serviceOk({ players: [] });

    const teamIds = [...new Set(candidates.map(({ row }) => row.team_id))];
    const [memberTeams, features] = await Promise.all([
      loadActorTeamIds(db, actorUserId, teamIds),
      loadFeatures(db, 'team', teamIds),
    ]);
    const shown = candidates.filter(
      ({ row }) => memberTeams.has(row.team_id) && features.get(row.team_id)?.has(Feature.PLAYER_DEVELOPMENT),
    );
    if (shown.length === 0) return serviceOk({ players: [] });

    const names = await loadTeamNames(db, [...new Set(shown.map(({ row }) => row.team_id))]);
    const players: DevelopmentPlayer[] = shown
      .filter(({ row }) => names.has(row.team_id))
      .map(({ row, relation }) => ({
        teamId: row.team_id,
        teamName: names.get(row.team_id) as string,
        playerId: row.id,
        firstName: row.first_name,
        lastName: row.last_name,
        relation,
      }))
      .sort(
        (a, b) =>
          a.teamName.localeCompare(b.teamName) || a.lastName.localeCompare(b.lastName) || a.firstName.localeCompare(b.firstName),
      );
    return serviceOk({ players });
  } catch (error) {
    if (!(error instanceof QueryFailure)) throw error;
    reportError('player-development.read', error.cause, { userId: actorUserId, details: { step: error.step } });
    return serviceError('failed', 'Could not load players. Try again.');
  }
}
