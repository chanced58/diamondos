import type { SupabaseClient } from '@supabase/supabase-js';
import {
  GOAL_LIMIT,
  createSeasonGoalSchema,
  deleteSeasonGoalSchema,
  moveSeasonGoalSchema,
  updateSeasonGoalSchema,
} from '@baseball/shared';
import { reportError } from '@/lib/errors/report-error';
import { invalidInput, serviceError, serviceOk, type ServiceResult } from '../result';
import { STALE_EDIT_MESSAGE } from './messages';
import { loadDevelopmentAccess, type DevelopmentAccess } from './authorize';

type GoalResult = ServiceResult<{ goalId: string }>;

interface GoalRow {
  id: string;
  season_id: string;
  metric: string | null;
  target_value: number | null;
  created_by_role: 'coach' | 'player';
  sort_order: number;
  created_at: string;
  updated_at: string;
}

interface Scope {
  teamId: string;
  playerId: string;
}

const GOAL_COLUMNS = 'id, season_id, metric, target_value, created_by_role, sort_order, created_at, updated_at';

function failed(scope: Scope, actorUserId: string, error: unknown, what: string): GoalResult {
  reportError('player-development.write', error, {
    teamId: scope.teamId,
    userId: actorUserId,
    details: { playerId: scope.playerId, step: what },
  });
  return serviceError('failed', 'Could not save the goal. Try again.');
}

/** Any coach may change any goal; the player only the goals a player wrote. */
export function mayChangeGoal(access: DevelopmentAccess, goal: Pick<GoalRow, 'created_by_role'>): boolean {
  return access.isCoach || (access.isPlayer && goal.created_by_role === 'player');
}

type Loaded =
  | { ok: true; access: DevelopmentAccess; goal: GoalRow }
  | { ok: false; result: GoalResult };

/** The access check and the goal lookup (scoped to this team and player) every write starts with. */
async function loadGoalForChange(
  db: SupabaseClient,
  actorUserId: string,
  scope: Scope & { goalId: string },
): Promise<Loaded> {
  const access = await loadDevelopmentAccess(db, scope.teamId, scope.playerId, actorUserId);
  if (!access.canView) return { ok: false, result: serviceError('not_found', 'Player not found.') };

  const { data, error } = await db
    .from('player_season_goals')
    .select(GOAL_COLUMNS)
    .eq('id', scope.goalId)
    .eq('team_id', scope.teamId)
    .eq('player_id', scope.playerId)
    .maybeSingle();
  if (error) return { ok: false, result: failed(scope, actorUserId, error, 'goal lookup') };
  const goal = data as GoalRow | null;
  if (!goal) return { ok: false, result: serviceError('not_found', 'Goal not found.') };
  if (!mayChangeGoal(access, goal)) {
    return { ok: false, result: serviceError('forbidden', 'You can not change this goal.') };
  }
  return { ok: true, access, goal };
}

export async function createSeasonGoal(db: SupabaseClient, actorUserId: string, input: unknown): Promise<GoalResult> {
  const parsed = createSeasonGoalSchema.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  const { teamId, playerId, seasonId, title, details, category, metric, targetValue } = parsed.data;
  const scope = { teamId, playerId };

  const access = await loadDevelopmentAccess(db, teamId, playerId, actorUserId);
  if (!access.canView) return serviceError('not_found', 'Player not found.');
  if (!access.isCoach && !access.isPlayer) return serviceError('forbidden', 'You can not add goals for this player.');

  const { data: season, error: seasonError } = await db
    .from('seasons')
    .select('id')
    .eq('id', seasonId)
    .eq('team_id', teamId)
    .maybeSingle();
  if (seasonError) return failed(scope, actorUserId, seasonError, 'season lookup');
  if (!season) return serviceError('invalid', 'That season does not belong to this team.');

  const { data: existing, error: existingError } = await db
    .from('player_season_goals')
    .select('sort_order')
    .eq('team_id', teamId)
    .eq('player_id', playerId)
    .eq('season_id', seasonId);
  if (existingError) return failed(scope, actorUserId, existingError, 'goal count');
  const rows = (existing ?? []) as Array<{ sort_order: number }>;
  if (rows.length >= GOAL_LIMIT) {
    return serviceError('conflict', `This player already has ${GOAL_LIMIT} goals this season.`);
  }

  const nextOrder = rows.reduce((max, row) => Math.max(max, row.sort_order + 1), 0);
  const { data: inserted, error } = await db
    .from('player_season_goals')
    .insert({
      team_id: teamId,
      player_id: playerId,
      season_id: seasonId,
      title,
      details: details ?? null,
      category,
      metric: metric ?? null,
      target_value: metric ? (targetValue ?? null) : null,
      sort_order: nextOrder,
      created_by: actorUserId,
      created_by_role: access.isCoach ? 'coach' : 'player',
    })
    .select('id')
    .single();
  if (error || !inserted) return failed(scope, actorUserId, error ?? new Error('no row returned'), 'insert');
  return serviceOk({ goalId: (inserted as { id: string }).id });
}

export async function updateSeasonGoal(db: SupabaseClient, actorUserId: string, input: unknown): Promise<GoalResult> {
  const parsed = updateSeasonGoalSchema.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  const { teamId, playerId, goalId, expectedUpdatedAt, ...patch } = parsed.data;
  const scope = { teamId, playerId };

  const loaded = await loadGoalForChange(db, actorUserId, { ...scope, goalId });
  if (!loaded.ok) return loaded.result;
  const { goal } = loaded;

  if (Date.parse(goal.updated_at) !== Date.parse(expectedUpdatedAt)) {
    return serviceError('conflict', STALE_EDIT_MESSAGE);
  }

  // Merge the patch over the stored row, then hold "metric set <=> target set" on the result.
  const metric = patch.metric === undefined ? goal.metric : patch.metric;
  let target = patch.targetValue === undefined ? goal.target_value : patch.targetValue;
  if (metric === null) {
    if (patch.targetValue !== undefined && patch.targetValue !== null) {
      return serviceError('invalid', 'A stat goal needs both a stat and a target.');
    }
    target = null;
  } else if (target === null) {
    return serviceError('invalid', 'A stat goal needs both a stat and a target.');
  }

  const changes: Record<string, unknown> = {};
  if (patch.title !== undefined) changes.title = patch.title;
  if (patch.details !== undefined) changes.details = patch.details;
  if (patch.category !== undefined) changes.category = patch.category;
  if (patch.status !== undefined) changes.status = patch.status;
  if (metric !== goal.metric || target !== goal.target_value) {
    changes.metric = metric;
    changes.target_value = target;
  }

  if (Object.keys(changes).length > 0) {
    const { data: updated, error } = await db
      .from('player_season_goals')
      .update(changes)
      .eq('id', goalId)
      .eq('updated_at', goal.updated_at)
      .select('id')
      .maybeSingle();
    if (error) return failed(scope, actorUserId, error, 'update');
    if (!updated) return serviceError('conflict', STALE_EDIT_MESSAGE);
  }
  return serviceOk({ goalId });
}

export async function deleteSeasonGoal(db: SupabaseClient, actorUserId: string, input: unknown): Promise<GoalResult> {
  const parsed = deleteSeasonGoalSchema.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  const { teamId, playerId, goalId } = parsed.data;

  const loaded = await loadGoalForChange(db, actorUserId, { teamId, playerId, goalId });
  if (!loaded.ok) return loaded.result;

  const { error } = await db.from('player_season_goals').delete().eq('id', goalId);
  if (error) return failed({ teamId, playerId }, actorUserId, error, 'delete');
  return serviceOk({ goalId });
}

export async function moveSeasonGoal(db: SupabaseClient, actorUserId: string, input: unknown): Promise<GoalResult> {
  const parsed = moveSeasonGoalSchema.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  const { teamId, playerId, goalId, direction } = parsed.data;
  const scope = { teamId, playerId };

  const loaded = await loadGoalForChange(db, actorUserId, { ...scope, goalId });
  if (!loaded.ok) return loaded.result;

  const { data, error } = await db
    .from('player_season_goals')
    .select('id, sort_order, created_at')
    .eq('team_id', teamId)
    .eq('player_id', playerId)
    .eq('season_id', loaded.goal.season_id)
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: true })
    .order('id', { ascending: true });
  if (error) return failed(scope, actorUserId, error, 'sibling lookup');

  const ordered = (data ?? []) as Array<{ id: string; sort_order: number }>;
  const index = ordered.findIndex((row) => row.id === goalId);
  const neighborIndex = direction === 'up' ? index - 1 : index + 1;
  if (index < 0 || neighborIndex < 0 || neighborIndex >= ordered.length) return serviceOk({ goalId });

  // Renumber every sibling 0..n-1 in the new order (gaps and ties are normal), writing only rows that change.
  [ordered[index], ordered[neighborIndex]] = [ordered[neighborIndex], ordered[index]];
  for (const [position, row] of ordered.entries()) {
    if (row.sort_order === position) continue;
    const { error: updateError } = await db
      .from('player_season_goals')
      .update({ sort_order: position })
      .eq('id', row.id);
    if (updateError) return failed(scope, actorUserId, updateError, 'move');
  }
  return serviceOk({ goalId });
}
