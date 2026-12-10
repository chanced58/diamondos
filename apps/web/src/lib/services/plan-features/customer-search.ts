import type { SupabaseClient } from '@supabase/supabase-js';
import { searchCustomersInputSchema, type SearchEntityType } from '@baseball/shared';
import { readPlayerProStates, type PlayerProState } from '@/lib/player-pro-status';
import { authorizePlatformAdmin } from '../organizations/authorize';
import { invalidInput, serviceOk, type ServiceResult } from '../result';
import {
  effectiveTier,
  entityKey,
  failed,
  groupByEntity,
  loadPlanSummaries,
  readByIds,
  resolveFeatureRows,
  type MatrixTier,
  type PlanOwnerType,
  type PlanSummary,
  type ResolvedFeatureRow,
} from './entity-features';

/**
 * Find a customer (`/admin/search`): one search across players, coaches,
 * teams, leagues and organizations, each match with its plan, Player Pro,
 * coached teams, override count and a link to its features page. Platform
 * admins only. Matching (and escaping the query) is `admin_search_entities`'.
 */

export const SEARCH_PAGE_SIZE = 25;
const COACH_ROLES = ['head_coach', 'assistant_coach', 'athletic_director'];

export interface CoachTeam {
  teamId: string;
  name: string;
  tier: MatrixTier;
}

export interface CustomerRow {
  entityType: SearchEntityType;
  /** The user id for a player or coach. */
  entityId: string;
  name: string;
  subtitle: string | null;
  /** Teams, leagues and organizations only. */
  plan: PlanSummary | null;
  /** Players only. */
  playerPro: PlayerProState | null;
  /** Coaches only: their teams by name. */
  coachTeams?: CoachTeam[];
  overrideCount: number;
  href: string;
}

export interface CustomerSearchPage {
  rows: CustomerRow[];
  total: number;
  page: number;
  pageSize: typeof SEARCH_PAGE_SIZE;
}

interface SearchHit {
  entity_type: SearchEntityType;
  entity_id: string;
  name: string;
  subtitle: string | null;
  total_count: number | string;
}

const PLAN_TYPES: ReadonlySet<string> = new Set<PlanOwnerType>(['team', 'league', 'organization']);

function featuresHref(type: string, id: string): string {
  return `/admin/features/${type}/${id}`;
}

/** Each coach's active coaching seats' teams, by team name. */
async function readCoachTeams(db: SupabaseClient, coachIds: readonly string[]): Promise<Map<string, Array<{ teamId: string; name: string }>>> {
  const seats = await readByIds<{ user_id: string; team_id: string; teams: { name: string } | Array<{ name: string }> | null }>(
    coachIds,
    (chunk, from, to) =>
      db
        .from('team_members')
        .select('user_id, team_id, teams(name)')
        .in('user_id', chunk)
        .eq('is_active', true)
        .in('role', COACH_ROLES)
        .order('id')
        .range(from, to),
  );
  const byCoach = new Map<string, Map<string, string>>();
  for (const seat of seats) {
    const team = Array.isArray(seat.teams) ? seat.teams[0] : seat.teams;
    const teams = byCoach.get(seat.user_id) ?? new Map<string, string>();
    teams.set(seat.team_id, team?.name ?? '');
    byCoach.set(seat.user_id, teams);
  }
  return new Map(
    [...byCoach].map(([userId, teams]) => [
      userId,
      [...teams]
        .map(([teamId, name]) => ({ teamId, name }))
        .sort((a, b) => a.name.localeCompare(b.name) || a.teamId.localeCompare(b.teamId)),
    ]),
  );
}

/** Overrides set on each matched player, team, league and organization, keyed `type:id`. */
async function countOverrides(db: SupabaseClient, hits: readonly SearchHit[]): Promise<Map<string, number>> {
  const ids = hits.filter((hit) => hit.entity_type !== 'coach').map((hit) => hit.entity_id);
  const rows = await readByIds<{ entity_type: string; entity_id: string }>(ids, (chunk, from, to) =>
    db.from('feature_overrides').select('entity_type, entity_id').in('entity_id', chunk).order('id').range(from, to),
  );
  const counts = new Map<string, number>();
  for (const row of rows) {
    const key = entityKey(row.entity_type, row.entity_id);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

async function describeHits(db: SupabaseClient, hits: readonly SearchHit[]): Promise<CustomerRow[]> {
  const idsOf = (type: SearchEntityType) => hits.filter((hit) => hit.entity_type === type).map((hit) => hit.entity_id);
  const coachTeams = await readCoachTeams(db, idsOf('coach'));
  const coachedTeamIds = [...coachTeams.values()].flat().map((team) => team.teamId);

  const [teamRows, leagueRows, organizationRows, overrideCounts, playerPro] = await Promise.all([
    resolveFeatureRows(db, 'team', [...idsOf('team'), ...coachedTeamIds]),
    resolveFeatureRows(db, 'league', idsOf('league')),
    resolveFeatureRows(db, 'organization', idsOf('organization')),
    countOverrides(db, hits),
    readPlayerProStates(db, idsOf('player')),
  ]);
  const rowsByType: Record<PlanOwnerType, Map<string, ResolvedFeatureRow[]>> = {
    team: groupByEntity(teamRows),
    league: groupByEntity(leagueRows),
    organization: groupByEntity(organizationRows),
  };
  const plans = await loadPlanSummaries(
    db,
    hits
      .filter((hit) => PLAN_TYPES.has(hit.entity_type))
      .map((hit) => {
        const type = hit.entity_type as PlanOwnerType;
        return { type, id: hit.entity_id, rows: rowsByType[type].get(hit.entity_id) ?? [] };
      }),
  );

  return hits.map((hit): CustomerRow => {
    const base = { entityType: hit.entity_type, entityId: hit.entity_id, name: hit.name, subtitle: hit.subtitle };
    if (hit.entity_type === 'coach') {
      const teams = (coachTeams.get(hit.entity_id) ?? []).map((team) => ({
        ...team,
        tier: effectiveTier(rowsByType.team.get(team.teamId)?.[0]?.tier),
      }));
      return {
        ...base,
        plan: null,
        playerPro: null,
        coachTeams: teams,
        overrideCount: 0,
        // A coach has no features of their own: open their first team (or, with none left, them as a person).
        href: teams[0] ? featuresHref('team', teams[0].teamId) : featuresHref('player', hit.entity_id),
      };
    }
    return {
      ...base,
      plan: plans.get(entityKey(hit.entity_type, hit.entity_id)) ?? null,
      playerPro: hit.entity_type === 'player' ? (playerPro.get(hit.entity_id) ?? null) : null,
      overrideCount: overrideCounts.get(entityKey(hit.entity_type, hit.entity_id)) ?? 0,
      href: featuresHref(hit.entity_type, hit.entity_id),
    };
  });
}

async function readSearchPage(
  db: SupabaseClient,
  query: string,
  types: string[],
  limit: number,
  offset: number,
): Promise<SearchHit[]> {
  const { data, error } = await db.rpc('admin_search_entities', {
    p_query: query,
    p_types: types,
    p_limit: limit,
    p_offset: offset,
  });
  if (error) throw error;
  return (data ?? []) as SearchHit[];
}

/** One page (25) of matches for the query, with the number of matches in all. */
export async function searchCustomers(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<CustomerSearchPage>> {
  const access = await authorizePlatformAdmin(db, actorUserId);
  if (!access.ok) return access;

  const parsed = searchCustomersInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const input = parsed.data;

  try {
    const hits = await readSearchPage(db, input.query, input.types, SEARCH_PAGE_SIZE, input.page * SEARCH_PAGE_SIZE);
    // Every row carries the count of all matches, so a page past the end, having
    // no rows, reads the count from the first match instead.
    const countRow = hits[0] ?? (input.page > 0 ? (await readSearchPage(db, input.query, input.types, 1, 0))[0] : undefined);
    const total = countRow ? Number(countRow.total_count) : 0;
    const rows = await describeHits(db, hits);
    return serviceOk({ rows, total, page: input.page, pageSize: SEARCH_PAGE_SIZE });
  } catch (error) {
    return failed('searchCustomers', `page=${input.page}`, actorUserId, error);
  }
}
