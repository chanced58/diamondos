'use server';

import { revalidatePath } from 'next/cache';
import { createClient } from '@/lib/supabase/stateless-client';
import type { NotesPage, PlayerDevelopment } from '@baseball/shared';
import { createServerClient } from '@/lib/supabase/server';
import { loadPlayerDevelopment } from '@/lib/services/player-development/load-development';
import {
  createSeasonGoal,
  deleteSeasonGoal,
  moveSeasonGoal,
  restoreSeasonGoal,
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
  restorePersonalGoal,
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

const PERSONAL_GOALS_PAGE = '/players/me/goals';

function serviceClient() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
}

/** Runs the service as the signed-in user and, after a successful write, refreshes the pages it changed. */
async function run<T>(service: Service<T>, input: unknown, changedPages: string[] = []): Promise<ServiceResult<T>> {
  const { data: { user } } = await createServerClient().auth.getUser();
  if (!user) return serviceError('forbidden', 'Not authenticated — please log in again.');

  const result = await service(serviceClient(), user.id, input);
  if (result.ok) for (const path of changedPages) revalidatePath(path);
  return result;
}

/** The pages a team-scoped write shows on, when the input names them: the Goals & notes page and the roster player page. */
function rosterPage(input: PageScope): string[] {
  return input.teamId && input.playerId
    ? [`/goals/${input.playerId}`, `/teams/${input.teamId}/roster/${input.playerId}`]
    : [];
}

/** A personal goal shows on the player's goals page and on the roster page it was written from. */
const personalGoalPages = (input: PageScope): string[] => [PERSONAL_GOALS_PAGE, ...rosterPage(input)];

type DevelopmentInput = { teamId: string; playerId: string; seasonId?: string };
type GoalWrite = PageScope & Record<string, unknown>;

export async function loadDevelopmentAction(input: DevelopmentInput): Promise<ServiceResult<PlayerDevelopment>> {
  return run(loadPlayerDevelopment, input);
}

export async function createSeasonGoalAction(input: GoalWrite) {
  return run(createSeasonGoal, input, rosterPage(input));
}
export async function updateSeasonGoalAction(input: GoalWrite) {
  return run(updateSeasonGoal, input, rosterPage(input));
}
export async function deleteSeasonGoalAction(input: GoalWrite) {
  return run(deleteSeasonGoal, input, rosterPage(input));
}
export async function restoreSeasonGoalAction(input: GoalWrite) {
  return run(restoreSeasonGoal, input, rosterPage(input));
}
export async function moveSeasonGoalAction(input: GoalWrite) {
  return run(moveSeasonGoal, input, rosterPage(input));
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
  return run(createPlayerNote, input, rosterPage(input));
}
export async function updateNoteAction(input: GoalWrite): Promise<ServiceResult<{ noteId: string }>> {
  return run(updatePlayerNote, input, rosterPage(input));
}
export async function deleteNoteAction(input: GoalWrite): Promise<ServiceResult<{ noteId: string }>> {
  return run(deletePlayerNote, input, rosterPage(input));
}

export async function createPersonalGoalAction(input: GoalWrite) {
  return run(createPersonalGoal, input, personalGoalPages(input));
}
export async function updatePersonalGoalAction(input: GoalWrite) {
  return run(updatePersonalGoal, input, personalGoalPages(input));
}
export async function deletePersonalGoalAction(input: GoalWrite) {
  return run(deletePersonalGoal, input, personalGoalPages(input));
}
export async function restorePersonalGoalAction(input: GoalWrite) {
  return run(restorePersonalGoal, input, personalGoalPages(input));
}
export async function setPersonalGoalsHiddenAction(input: GoalWrite) {
  return run(setPersonalGoalsHidden, input, personalGoalPages(input));
}
