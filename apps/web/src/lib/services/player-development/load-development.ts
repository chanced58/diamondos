import type { SupabaseClient } from '@supabase/supabase-js';
import {
  GOAL_STAT_METRICS,
  developmentQuerySchema,
  goalProgress,
  metricValue,
  type GoalMetricKey,
  type PersonalGoal,
  type PlayerDevelopment,
  type SeasonGoal,
} from '@baseball/shared';
import { reportError } from '@/lib/errors/report-error';
import { loadTeamSeasonStats } from '@/lib/stats/load-season-stats';
import { invalidInput, serviceError, serviceOk, type ServiceResult } from '../result';
import { developmentPlanRefusal, loadDevelopmentAccess, type DevelopmentAccess } from './authorize';
import { readNotesPage } from './player-notes';
import { mayChangeGoal } from './season-goals';

const FALLBACK_AUTHOR_NAME = 'Team member';
const GOAL_ORDER_COLUMNS = ['sort_order', 'created_at', 'id'] as const;

interface SeasonRow {
  id: string;
  name: string;
  is_active: boolean;
}

interface SeasonGoalRow {
  id: string;
  title: string;
  details: string | null;
  category: SeasonGoal['category'];
  metric: GoalMetricKey | null;
  target_value: number | null;
  status: SeasonGoal['status'];
  created_by: string | null;
  created_by_role: 'coach' | 'player';
  updated_at: string;
}

interface PersonalGoalRow {
  id: string;
  title: string;
  details: string | null;
  target_date: string | null;
  status: PersonalGoal['status'];
  updated_at: string;
}

interface StatLines {
  batting: Parameters<typeof metricValue>[1];
  pitching: Parameters<typeof metricValue>[2];
  statInnings: number;
}

function check<T>(data: T | null, error: { message?: string } | null, what: string): T | null {
  if (error) throw new Error(`player-development read: ${what} failed: ${error.message ?? 'unknown error'}`);
  return data;
}

/** The team's seasons, active first then newest, and the one to show: the requested, else active, else newest. */
async function loadSeasons(
  db: SupabaseClient,
  teamId: string,
  requested: string | undefined,
): Promise<{ seasons: PlayerDevelopment['seasons']; seasonId: string | null }> {
  const { data, error } = await db
    .from('seasons')
    .select('id, name, is_active')
    .eq('team_id', teamId)
    .order('start_date', { ascending: false });
  const rows = check((data ?? []) as SeasonRow[], error, 'season lookup') ?? [];
  const seasons = [...rows]
    .sort((a, b) => Number(b.is_active) - Number(a.is_active))
    .map((row) => ({ id: row.id, name: row.name, isActive: row.is_active }));
  const chosen =
    seasons.find((season) => season.id === requested) ?? seasons.find((season) => season.isActive) ?? seasons[0];
  return { seasons, seasonId: chosen?.id ?? null };
}

async function loadAuthorNames(db: SupabaseClient, userIds: string[]): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  if (userIds.length === 0) return names;
  const { data, error } = await db.from('user_profiles').select('id, first_name, last_name').in('id', userIds);
  const rows = check((data ?? []) as Array<{ id: string; first_name: string | null; last_name: string | null }>, error, 'author lookup') ?? [];
  for (const row of rows) {
    const name = [row.first_name, row.last_name].map((part) => part?.trim()).filter(Boolean).join(' ');
    if (name) names.set(row.id, name);
  }
  return names;
}

/** The player's stat lines for the season, or null (reported) when the stats can't be loaded. */
async function loadStatLines(
  db: SupabaseClient,
  teamId: string,
  playerId: string,
  seasonId: string,
  actorUserId: string,
): Promise<StatLines | null> {
  try {
    const stats = await loadTeamSeasonStats(db, teamId, { seasonId, includeCatcher: false, includeOpponents: false });
    return {
      batting: stats.batting.find((line) => line.playerId === playerId) ?? null,
      pitching: stats.pitching.find((line) => line.playerId === playerId) ?? null,
      statInnings: stats.statInnings,
    };
  } catch (error) {
    reportError('player-development.stats', error, { teamId, userId: actorUserId, details: { playerId, seasonId } });
    return null;
  }
}

function progressFor(row: SeasonGoalRow, stats: StatLines | null): SeasonGoal['progress'] {
  if (!stats || !row.metric || row.target_value === null) return null;
  const metric = GOAL_STAT_METRICS.find((candidate) => candidate.key === row.metric);
  if (!metric) return null;
  return goalProgress(metric, metricValue(metric.key, stats.batting, stats.pitching, stats.statInnings), row.target_value);
}

async function loadSeasonGoals(
  db: SupabaseClient,
  access: DevelopmentAccess,
  scope: { teamId: string; playerId: string; seasonId: string | null; actorUserId: string },
): Promise<SeasonGoal[]> {
  if (!scope.seasonId) return [];
  let query = db
    .from('player_season_goals')
    .select('id, title, details, category, metric, target_value, status, created_by, created_by_role, sort_order, created_at, updated_at')
    .eq('team_id', scope.teamId)
    .eq('player_id', scope.playerId)
    .eq('season_id', scope.seasonId)
    .is('deleted_at', null);
  for (const column of GOAL_ORDER_COLUMNS) query = query.order(column, { ascending: true });
  const { data, error } = await query;
  const rows = check((data ?? []) as SeasonGoalRow[], error, 'season goal lookup') ?? [];
  if (rows.length === 0) return [];

  const authorIds = [...new Set(rows.map((row) => row.created_by).filter((id): id is string => Boolean(id)))];
  const [names, stats] = await Promise.all([
    loadAuthorNames(db, authorIds),
    rows.some((row) => row.metric && row.target_value !== null)
      ? loadStatLines(db, scope.teamId, scope.playerId, scope.seasonId, scope.actorUserId)
      : Promise.resolve(null),
  ]);

  return rows.map((row) => {
    const mayChange = mayChangeGoal(access, row);
    return {
      id: row.id,
      title: row.title,
      details: row.details,
      category: row.category,
      metric: row.metric,
      targetValue: row.target_value,
      status: row.status,
      createdByRole: row.created_by_role,
      createdByName: (row.created_by && names.get(row.created_by)) || FALLBACK_AUTHOR_NAME,
      updatedAt: row.updated_at,
      progress: progressFor(row, stats),
      canEdit: mayChange,
      canDelete: mayChange,
    };
  });
}

async function loadPersonalGoals(
  db: SupabaseClient,
  access: DevelopmentAccess,
): Promise<PlayerDevelopment['personalGoals']> {
  // A deactivated player's goals aren't this team's to see; say nothing rather than "accepts their invitation".
  if (!access.rosterActive) return { state: 'hidden', goals: [], canAdd: false, canHide: false, hidden: false };
  if (!access.playerUserId) return { state: 'no_login', goals: [], canAdd: false, canHide: false, hidden: false };

  // Hidden from this team: only the player still sees (and can show) them.
  const hidden = access.personalGoalsHidden;
  if (hidden && !access.isPlayer) return { state: 'hidden', goals: [], canAdd: false, canHide: false, hidden: true };

  let query = db.from('player_personal_goals').select('id, title, details, target_date, status, sort_order, created_at, updated_at').eq('user_id', access.playerUserId).is('deleted_at', null);
  for (const column of GOAL_ORDER_COLUMNS) query = query.order(column, { ascending: true });
  const { data, error } = await query;
  const rows = check((data ?? []) as PersonalGoalRow[], error, 'personal goal lookup') ?? [];

  const canEdit = access.isPlayer || access.isParent;
  return {
    state: hidden ? 'hidden' : 'shown',
    goals: rows.map((row) => ({
      id: row.id,
      title: row.title,
      details: row.details,
      targetDate: row.target_date,
      status: row.status,
      updatedAt: row.updated_at,
      canEdit,
    })),
    canAdd: canEdit,
    canHide: access.isPlayer,
    hidden,
  };
}

async function loadPlayerName(
  db: SupabaseClient,
  teamId: string,
  playerId: string,
): Promise<{ firstName: string; lastName: string; userId: string | null } | null> {
  const { data, error } = await db
    .from('players')
    .select('first_name, last_name, user_id')
    .eq('id', playerId)
    .eq('team_id', teamId)
    .maybeSingle();
  const row = check(data as { first_name: string; last_name: string; user_id: string | null } | null, error, 'player lookup');
  return row ? { firstName: row.first_name, lastName: row.last_name, userId: row.user_id } : null;
}

/**
 * The one read behind the web player page and the mobile Goals & notes screen: season goals with stat
 * progress, personal goals, the shared note thread and, only for coaches, the coach thread. The `coachNotes`
 * key is absent from everyone else's response.
 */
export async function loadPlayerDevelopment(
  db: SupabaseClient,
  actorUserId: string,
  input: unknown,
): Promise<ServiceResult<PlayerDevelopment>> {
  const parsed = developmentQuerySchema.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  const { teamId, playerId, seasonId: requestedSeasonId } = parsed.data;

  try {
    const access = await loadDevelopmentAccess(db, teamId, playerId, actorUserId);
    if (!access.canView) return serviceError('not_found', 'Player not found.');
    const planRefusal = await developmentPlanRefusal(db, teamId);
    if (planRefusal) return planRefusal;

    const player = await loadPlayerName(db, teamId, playerId);
    if (!player) return serviceError('not_found', 'Player not found.');

    const { seasons, seasonId } = await loadSeasons(db, teamId, requestedSeasonId);
    const [seasonGoals, personalGoals, sharedNotes, coachNotes] = await Promise.all([
      loadSeasonGoals(db, access, { teamId, playerId, seasonId, actorUserId }),
      loadPersonalGoals(db, access),
      readNotesPage(db, access, teamId, playerId, 'shared', undefined, actorUserId),
      access.isCoach ? readNotesPage(db, access, teamId, playerId, 'coach', undefined, actorUserId) : Promise.resolve(null),
    ]);

    const development: PlayerDevelopment = {
      player: { id: playerId, firstName: player.firstName, lastName: player.lastName, userId: player.userId },
      seasons,
      seasonId,
      seasonGoals,
      personalGoals,
      sharedNotes,
      can: {
        addSeasonGoal: (access.isCoach || access.isPlayer) && seasonId !== null,
        addSharedNote: access.isCoach || access.isPlayer || access.isParent,
        isCoach: access.isCoach,
      },
    };
    if (coachNotes) development.coachNotes = coachNotes;
    return serviceOk(development);
  } catch (error) {
    reportError('player-development.read', error, { teamId, userId: actorUserId, details: { playerId } });
    return serviceError('failed', 'Could not load goals and notes. Try again.');
  }
}
