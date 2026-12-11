import type { SupabaseClient } from '@supabase/supabase-js';
import {
  GOAL_LIMIT,
  GOAL_UNDO_WINDOW_MS,
  createPersonalGoalSchema,
  deletePersonalGoalSchema,
  personalGoalsQuerySchema,
  restorePersonalGoalSchema,
  setPersonalGoalsHiddenSchema,
  updatePersonalGoalSchema,
  type PersonalGoal,
} from '@baseball/shared';
import { reportError } from '@/lib/errors/report-error';
import { invalidInput, serviceError, serviceOk, type ServiceResult } from '../result';
import { STALE_EDIT_MESSAGE } from './messages';
import { canActForPlayerLogin, personalGoalsPlanRefusal } from './authorize';

type GoalResult = ServiceResult<{ goalId: string }>;

interface PersonalGoalRow {
  id: string;
  title: string;
  details: string | null;
  target_date: string | null;
  status: PersonalGoal['status'];
  sort_order: number;
  updated_at: string;
}

const GOAL_COLUMNS = 'id, title, details, target_date, status, sort_order, updated_at';

class QueryFailure extends Error {
  constructor(readonly step: string, readonly cause: unknown) {
    super(`personal goals ${step} failed`);
  }
}

/** Reports a database failure with the login it concerned; the caller answers `failed`. */
function reportFailure(actorUserId: string, playerUserId: string, error: unknown, step: string) {
  reportError('player-development.write', error, {
    userId: actorUserId,
    details: { playerUserId, step },
  });
  return serviceError('failed', 'Could not save the goal. Try again.');
}

function toGoal(row: PersonalGoalRow, canEdit: boolean): PersonalGoal {
  return {
    id: row.id,
    title: row.title,
    details: row.details,
    targetDate: row.target_date,
    status: row.status,
    updatedAt: row.updated_at,
    canEdit,
  };
}

/** Teams where an active player record of the login has an active roster membership. */
async function loadPlayerTeams(
  db: SupabaseClient,
  playerUserId: string,
): Promise<Array<{ teamId: string; teamName: string }>> {
  const { data: players, error: playersError } = await db
    .from('players')
    .select('id')
    .eq('user_id', playerUserId)
    .eq('is_active', true);
  if (playersError) throw new QueryFailure('player lookup', playersError);
  const playerIds = ((players ?? []) as Array<{ id: string }>).map((p) => p.id);
  if (playerIds.length === 0) return [];

  const { data: memberships, error: membershipError } = await db
    .from('player_team_memberships')
    .select('player_id, team_id')
    .in('player_id', playerIds)
    .eq('is_active', true);
  if (membershipError) throw new QueryFailure('membership lookup', membershipError);
  const teamIds = [...new Set(((memberships ?? []) as Array<{ team_id: string }>).map((m) => m.team_id))];
  if (teamIds.length === 0) return [];

  const { data: teams, error: teamsError } = await db.from('teams').select('id, name').in('id', teamIds);
  if (teamsError) throw new QueryFailure('team lookup', teamsError);
  return ((teams ?? []) as Array<{ id: string; name: string }>)
    .map((team) => ({ teamId: team.id, teamName: team.name }))
    .sort((a, b) => a.teamName.localeCompare(b.teamName));
}

export async function listPersonalGoals(
  db: SupabaseClient,
  actorUserId: string,
  input: unknown,
): Promise<ServiceResult<{ goals: PersonalGoal[]; teams: Array<{ teamId: string; teamName: string; hidden: boolean }>; canHide: boolean }>> {
  const parsed = personalGoalsQuerySchema.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  const { playerUserId } = parsed.data;

  const actor = await canActForPlayerLogin(db, actorUserId, playerUserId);
  if (!actor.allowed) return serviceError('not_found', 'Player not found.');
  const planRefusal = await personalGoalsPlanRefusal(db, playerUserId);
  if (planRefusal) return planRefusal;

  try {
    const { data: goalRows, error: goalsError } = await db
      .from('player_personal_goals')
      .select(GOAL_COLUMNS)
      .eq('user_id', playerUserId)
      .is('deleted_at', null)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true })
      .order('id', { ascending: true });
    if (goalsError) throw new QueryFailure('goal lookup', goalsError);

    const teams = await loadPlayerTeams(db, playerUserId);
    const { data: hiddenRows, error: hiddenError } = await db
      .from('player_personal_goal_hidden_teams')
      .select('team_id')
      .eq('user_id', playerUserId);
    if (hiddenError) throw new QueryFailure('hidden-teams lookup', hiddenError);
    const hidden = new Set(((hiddenRows ?? []) as Array<{ team_id: string }>).map((row) => row.team_id));

    return serviceOk({
      goals: ((goalRows ?? []) as PersonalGoalRow[]).map((row) => toGoal(row, true)),
      teams: teams.map((team) => ({ ...team, hidden: hidden.has(team.teamId) })),
      canHide: actor.isPlayer,
    });
  } catch (error) {
    if (!(error instanceof QueryFailure)) throw error;
    reportFailure(actorUserId, playerUserId, error.cause, error.step);
    return serviceError('failed', 'Could not load goals. Try again.');
  }
}

export async function createPersonalGoal(db: SupabaseClient, actorUserId: string, input: unknown): Promise<GoalResult> {
  const parsed = createPersonalGoalSchema.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  const { playerUserId, title, details, targetDate } = parsed.data;

  const actor = await canActForPlayerLogin(db, actorUserId, playerUserId);
  if (!actor.allowed) return serviceError('forbidden', 'You can not add goals for this player.');
  const planRefusal = await personalGoalsPlanRefusal(db, playerUserId);
  if (planRefusal) return planRefusal;

  const { data: existing, error: existingError } = await db
    .from('player_personal_goals')
    .select('sort_order')
    .eq('user_id', playerUserId)
    .is('deleted_at', null);
  if (existingError) return reportFailure(actorUserId, playerUserId, existingError, 'goal count');
  const rows = (existing ?? []) as Array<{ sort_order: number }>;
  if (rows.length >= GOAL_LIMIT) {
    return serviceError('conflict', `This player already has ${GOAL_LIMIT} personal goals.`);
  }

  const nextOrder = rows.reduce((max, row) => Math.max(max, row.sort_order + 1), 0);
  const { data: inserted, error } = await db
    .from('player_personal_goals')
    .insert({
      user_id: playerUserId,
      title,
      details: details ?? null,
      target_date: targetDate ?? null,
      sort_order: nextOrder,
      created_by: actorUserId,
    })
    .select('id')
    .single();
  if (error || !inserted) return reportFailure(actorUserId, playerUserId, error ?? new Error('no row returned'), 'insert');
  return serviceOk({ goalId: (inserted as { id: string }).id });
}

type Loaded = { ok: true; goal: PersonalGoalRow } | { ok: false; result: GoalResult };

/** Goals deleted before this time are past Undo: purged, and never restored. */
const undoCutoff = (): string => new Date(Date.now() - GOAL_UNDO_WINDOW_MS).toISOString();

/**
 * The login check and the goal lookup (scoped to the login) every change starts with.
 * Only a goal that isn't deleted, or with `deleted`, only one deleted within the undo window.
 */
async function loadGoalForChange(
  db: SupabaseClient,
  actorUserId: string,
  playerUserId: string,
  goalId: string,
  { deleted = false }: { deleted?: boolean } = {},
): Promise<Loaded> {
  const actor = await canActForPlayerLogin(db, actorUserId, playerUserId);
  if (!actor.allowed) return { ok: false, result: serviceError('forbidden', 'You can not change this goal.') };
  const planRefusal = await personalGoalsPlanRefusal(db, playerUserId);
  if (planRefusal) return { ok: false, result: planRefusal };

  const lookup = db.from('player_personal_goals').select(GOAL_COLUMNS).eq('id', goalId).eq('user_id', playerUserId);
  const { data, error } = await (deleted ? lookup.gte('deleted_at', undoCutoff()) : lookup.is('deleted_at', null)).maybeSingle();
  if (error) return { ok: false, result: reportFailure(actorUserId, playerUserId, error, 'goal lookup') };
  if (!data) {
    return { ok: false, result: serviceError('not_found', deleted ? 'This goal can no longer be restored.' : 'Goal not found.') };
  }
  return { ok: true, goal: data as PersonalGoalRow };
}

export async function updatePersonalGoal(db: SupabaseClient, actorUserId: string, input: unknown): Promise<GoalResult> {
  const parsed = updatePersonalGoalSchema.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  const { playerUserId, goalId, expectedUpdatedAt, ...patch } = parsed.data;

  const loaded = await loadGoalForChange(db, actorUserId, playerUserId, goalId);
  if (!loaded.ok) return loaded.result;
  const { goal } = loaded;

  if (Date.parse(goal.updated_at) !== Date.parse(expectedUpdatedAt)) {
    return serviceError('conflict', STALE_EDIT_MESSAGE);
  }

  const changes: Record<string, unknown> = {};
  if (patch.title !== undefined) changes.title = patch.title;
  if (patch.details !== undefined) changes.details = patch.details;
  if (patch.targetDate !== undefined) changes.target_date = patch.targetDate;
  if (patch.status !== undefined) changes.status = patch.status;

  if (Object.keys(changes).length > 0) {
    const { data: updated, error } = await db
      .from('player_personal_goals')
      .update(changes)
      .eq('id', goalId)
      .eq('user_id', playerUserId)
      .eq('updated_at', goal.updated_at)
      .select('id')
      .maybeSingle();
    if (error) return reportFailure(actorUserId, playerUserId, error, 'update');
    if (!updated) return serviceError('conflict', STALE_EDIT_MESSAGE);
  }
  return serviceOk({ goalId });
}

/**
 * Soft-deletes the goal (its notes keep their link, so Undo can restore it whole), then purges the
 * login's goals deleted longer ago than the undo window; only then do their notes lose the link.
 */
export async function deletePersonalGoal(db: SupabaseClient, actorUserId: string, input: unknown): Promise<GoalResult> {
  const parsed = deletePersonalGoalSchema.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  const { playerUserId, goalId } = parsed.data;

  const loaded = await loadGoalForChange(db, actorUserId, playerUserId, goalId);
  if (!loaded.ok) return loaded.result;

  const { error } = await db
    .from('player_personal_goals')
    .update({ deleted_at: new Date().toISOString() })
    .eq('id', goalId)
    .eq('user_id', playerUserId)
    .is('deleted_at', null);
  if (error) return reportFailure(actorUserId, playerUserId, error, 'delete');

  // The delete has happened; a failed purge is reported and retried by the next delete.
  const { error: purgeError } = await db
    .from('player_personal_goals')
    .delete()
    .eq('user_id', playerUserId)
    .lt('deleted_at', undoCutoff());
  if (purgeError) reportFailure(actorUserId, playerUserId, purgeError, 'purge');
  return serviceOk({ goalId });
}

/** Undo of a delete: brings back a goal deleted within the undo window with its id, so its notes are still on it. */
export async function restorePersonalGoal(db: SupabaseClient, actorUserId: string, input: unknown): Promise<GoalResult> {
  const parsed = restorePersonalGoalSchema.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  const { playerUserId, goalId } = parsed.data;

  const loaded = await loadGoalForChange(db, actorUserId, playerUserId, goalId, { deleted: true });
  if (!loaded.ok) return loaded.result;

  const { data: live, error: liveError } = await db
    .from('player_personal_goals')
    .select('id')
    .eq('user_id', playerUserId)
    .is('deleted_at', null);
  if (liveError) return reportFailure(actorUserId, playerUserId, liveError, 'goal count');
  if ((live ?? []).length >= GOAL_LIMIT) {
    return serviceError('conflict', `This player already has ${GOAL_LIMIT} personal goals.`);
  }

  const { data: restored, error } = await db
    .from('player_personal_goals')
    .update({ deleted_at: null })
    .eq('id', goalId)
    .eq('user_id', playerUserId)
    .gte('deleted_at', undoCutoff())
    .select('id')
    .maybeSingle();
  if (error) return reportFailure(actorUserId, playerUserId, error, 'restore');
  if (!restored) return serviceError('not_found', 'This goal can no longer be restored.');
  return serviceOk({ goalId });
}

/** The player (never a parent) hides their personal goals from one of their teams, or shows them again. */
export async function setPersonalGoalsHidden(
  db: SupabaseClient,
  actorUserId: string,
  input: unknown,
): Promise<ServiceResult<{ teamId: string; hidden: boolean }>> {
  const parsed = setPersonalGoalsHiddenSchema.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  const { playerUserId, teamId, hidden } = parsed.data;

  const actor = await canActForPlayerLogin(db, actorUserId, playerUserId);
  if (!actor.allowed || !actor.isPlayer) {
    return serviceError('forbidden', 'Only the player can change who sees their personal goals.');
  }
  const planRefusal = await personalGoalsPlanRefusal(db, playerUserId);
  if (planRefusal) return planRefusal;

  let teams: Array<{ teamId: string }>;
  try {
    teams = await loadPlayerTeams(db, playerUserId);
  } catch (error) {
    if (!(error instanceof QueryFailure)) throw error;
    reportFailure(actorUserId, playerUserId, error.cause, error.step);
    return serviceError('failed', 'Could not save the setting. Try again.');
  }
  if (!teams.some((team) => team.teamId === teamId)) return serviceError('not_found', 'Team not found.');

  const { error } = hidden
    ? await db
        .from('player_personal_goal_hidden_teams')
        .upsert({ user_id: playerUserId, team_id: teamId }, { onConflict: 'user_id,team_id', ignoreDuplicates: true })
    : await db.from('player_personal_goal_hidden_teams').delete().eq('user_id', playerUserId).eq('team_id', teamId);
  if (error) return reportFailure(actorUserId, playerUserId, error, hidden ? 'hide' : 'show');
  return serviceOk({ teamId, hidden });
}
