'use server';

import { revalidatePath } from 'next/cache';
import { createClient } from '@supabase/supabase-js';
import type { NotesPage, PlayerDevelopment } from '@baseball/shared';
import { createServerClient } from '@/lib/supabase/server';
import { loadPlayerDevelopment } from '@/lib/services/player-development/load-development';
import {
  createSeasonGoal,
  deleteSeasonGoal,
  moveSeasonGoal,
  updateSeasonGoal,
} from '@/lib/services/player-development/season-goals';
import {
  createPlayerNote,
  deletePlayerNote,
  listPlayerNotes,
  updatePlayerNote,
} from '@/lib/services/player-development/player-notes';
import {
  createPersonalGoal,
  deletePersonalGoal,
  setPersonalGoalsHidden,
  updatePersonalGoal,
} from '@/lib/services/player-development/personal-goals';
import { serviceError, type ServiceResult } from '@/lib/services/result';

type Service<T> = (db: ReturnType<typeof serviceClient>, actorUserId: string, input: unknown) => Promise<ServiceResult<T>>;

/** Where a player's goals show, for revalidation. Both ids are checked by the service, not here. */
interface PageScope {
  teamId?: string;
  playerId?: string;
}

function serviceClient() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
}

async function run<T>(service: Service<T>, input: unknown, scope?: PageScope): Promise<ServiceResult<T>> {
  const { data: { user } } = await createServerClient().auth.getUser();
  if (!user) return serviceError('forbidden', 'Not authenticated — please log in again.');

  const result = await service(serviceClient(), user.id, input);
  if (result.ok && scope?.teamId && scope.playerId) {
    revalidatePath(`/teams/${scope.teamId}/roster/${scope.playerId}`);
  }
  if (result.ok) revalidatePath('/players/me/goals');
  return result;
}

const scopeOf = (input: PageScope): PageScope => ({ teamId: input.teamId, playerId: input.playerId });

type DevelopmentInput = { teamId: string; playerId: string; seasonId?: string };
type GoalWrite = PageScope & Record<string, unknown>;

export async function loadDevelopmentAction(input: DevelopmentInput): Promise<ServiceResult<PlayerDevelopment>> {
  return run(loadPlayerDevelopment, input);
}

export async function createSeasonGoalAction(input: GoalWrite) {
  return run(createSeasonGoal, input, scopeOf(input));
}
export async function updateSeasonGoalAction(input: GoalWrite) {
  return run(updateSeasonGoal, input, scopeOf(input));
}
export async function deleteSeasonGoalAction(input: GoalWrite) {
  return run(deleteSeasonGoal, input, scopeOf(input));
}
export async function moveSeasonGoalAction(input: GoalWrite) {
  return run(moveSeasonGoal, input, scopeOf(input));
}

export async function listNotesAction(input: {
  teamId: string;
  playerId: string;
  section: 'shared' | 'coach';
  cursor?: string;
}): Promise<ServiceResult<NotesPage>> {
  return run(listPlayerNotes, input);
}
export async function createNoteAction(input: GoalWrite): Promise<ServiceResult<{ noteId: string }>> {
  return run(createPlayerNote, input, scopeOf(input));
}
export async function updateNoteAction(input: GoalWrite): Promise<ServiceResult<{ noteId: string }>> {
  return run(updatePlayerNote, input, scopeOf(input));
}
export async function deleteNoteAction(input: GoalWrite): Promise<ServiceResult<{ noteId: string }>> {
  return run(deletePlayerNote, input, scopeOf(input));
}

export async function createPersonalGoalAction(input: GoalWrite) {
  return run(createPersonalGoal, input, scopeOf(input));
}
export async function updatePersonalGoalAction(input: GoalWrite) {
  return run(updatePersonalGoal, input, scopeOf(input));
}
export async function deletePersonalGoalAction(input: GoalWrite) {
  return run(deletePersonalGoal, input, scopeOf(input));
}
export async function setPersonalGoalsHiddenAction(input: GoalWrite) {
  return run(setPersonalGoalsHidden, input, scopeOf(input));
}
