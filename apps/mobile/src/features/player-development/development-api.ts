import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  developmentPlayersResponseSchema,
  notesPageResponseSchema,
  personalGoalsResponseSchema,
  playerDevelopmentResponseSchema,
  type DevelopmentPlayer,
  type GoalCategory,
  type GoalMetricKey,
  type GoalStatus,
  type NotesPage,
  type PersonalGoal,
  type PlayerDevelopment,
} from '@baseball/shared';
import { apiClient, type ApiClient } from '../../lib/api-client';

/**
 * A player's season goals, personal goals and notes through
 * `/api/m/v1/teams/:teamId/players/:playerId/{development,season-goals,notes}`,
 * `/api/m/v1/players/:userId/personal-goals` and `/api/m/v1/me/development-players`.
 * Online-only: no WatermelonDB mirror.
 */

export type NoteSection = 'shared' | 'coach';
export type PersonalGoalsView = Awaited<ReturnType<typeof fetchPersonalGoals>>;

const playerPath = (teamId: string, playerId: string) => `/teams/${encodeURIComponent(teamId)}/players/${encodeURIComponent(playerId)}`;
const personalPath = (userId: string) => `/players/${encodeURIComponent(userId)}/personal-goals`;

// ------------------------------------------------------------------ reads

export function fetchDevelopment(teamId: string, playerId: string, seasonId?: string, client: ApiClient = apiClient): Promise<PlayerDevelopment> {
  const query = seasonId ? `?seasonId=${encodeURIComponent(seasonId)}` : '';
  return client.get(`${playerPath(teamId, playerId)}/development${query}`, playerDevelopmentResponseSchema);
}

export function fetchNotesPage(
  teamId: string,
  playerId: string,
  section: NoteSection,
  cursor?: string,
  client: ApiClient = apiClient,
): Promise<NotesPage> {
  const cursorQuery = cursor ? `&cursor=${encodeURIComponent(cursor)}` : '';
  return client.get(`${playerPath(teamId, playerId)}/notes?section=${section}${cursorQuery}`, notesPageResponseSchema);
}

export function fetchPersonalGoals(userId: string, client: ApiClient = apiClient) {
  return client.get(personalPath(userId), personalGoalsResponseSchema);
}

export async function fetchDevelopmentPlayers(client: ApiClient = apiClient): Promise<DevelopmentPlayer[]> {
  const { players } = await client.get('/me/development-players', developmentPlayersResponseSchema);
  return players;
}

// ----------------------------------------------------------------- writes

export interface NewSeasonGoal {
  seasonId: string;
  title: string;
  details: string | null;
  category: GoalCategory;
  metric: GoalMetricKey | null;
  targetValue: number | null;
}

export interface SeasonGoalChanges {
  expectedUpdatedAt: string;
  title?: string;
  details?: string | null;
  category?: GoalCategory;
  metric?: GoalMetricKey | null;
  targetValue?: number | null;
  status?: GoalStatus;
}

export const createSeasonGoal = (teamId: string, playerId: string, goal: NewSeasonGoal, client: ApiClient = apiClient) =>
  client.post(`${playerPath(teamId, playerId)}/season-goals`, goal);

export const updateSeasonGoal = (teamId: string, playerId: string, goalId: string, changes: SeasonGoalChanges, client: ApiClient = apiClient) =>
  client.patch(`${playerPath(teamId, playerId)}/season-goals/${encodeURIComponent(goalId)}`, changes);

export const deleteSeasonGoal = (teamId: string, playerId: string, goalId: string, client: ApiClient = apiClient) =>
  client.delete(`${playerPath(teamId, playerId)}/season-goals/${encodeURIComponent(goalId)}`);

export const moveSeasonGoal = (teamId: string, playerId: string, goalId: string, direction: 'up' | 'down', client: ApiClient = apiClient) =>
  client.post(`${playerPath(teamId, playerId)}/season-goals/${encodeURIComponent(goalId)}/move`, { direction });

export interface NewNote {
  section: NoteSection;
  body: string;
  seasonGoalId?: string | null;
  personalGoalId?: string | null;
}

export const createNote = (teamId: string, playerId: string, note: NewNote, client: ApiClient = apiClient) =>
  client.post(`${playerPath(teamId, playerId)}/notes`, note);

export const updateNote = (
  teamId: string,
  playerId: string,
  noteId: string,
  changes: { expectedUpdatedAt: string; body: string },
  client: ApiClient = apiClient,
) => client.patch(`${playerPath(teamId, playerId)}/notes/${encodeURIComponent(noteId)}`, changes);

export const deleteNote = (teamId: string, playerId: string, noteId: string, client: ApiClient = apiClient) =>
  client.delete(`${playerPath(teamId, playerId)}/notes/${encodeURIComponent(noteId)}`);

export interface NewPersonalGoal {
  title: string;
  details?: string | null;
  targetDate?: string | null;
}

export interface PersonalGoalChanges {
  expectedUpdatedAt: string;
  title?: string;
  details?: string | null;
  targetDate?: string | null;
  status?: GoalStatus;
}

export const createPersonalGoal = (userId: string, goal: NewPersonalGoal, client: ApiClient = apiClient) =>
  client.post(personalPath(userId), goal);

export const updatePersonalGoal = (userId: string, goalId: string, changes: PersonalGoalChanges, client: ApiClient = apiClient) =>
  client.patch(`${personalPath(userId)}/${encodeURIComponent(goalId)}`, changes);

export const deletePersonalGoal = (userId: string, goalId: string, client: ApiClient = apiClient) =>
  client.delete(`${personalPath(userId)}/${encodeURIComponent(goalId)}`);

export const setPersonalGoalsHidden = (userId: string, teamId: string, hidden: boolean, client: ApiClient = apiClient) =>
  client.put(`${personalPath(userId)}/hidden-teams/${encodeURIComponent(teamId)}`, { hidden });

// ------------------------------------------------------------------ hooks

/** Every query for one player starts with this, so one invalidation refreshes goals, notes and the season. */
const playerKey = (teamId: string, playerId: string) => ['development', teamId, playerId] as const;
export const developmentQueryKey = (teamId: string, playerId: string, seasonId?: string) =>
  [...playerKey(teamId, playerId), 'view', seasonId ?? null] as const;

export function useDevelopment(teamId: string | null, playerId: string, seasonId?: string) {
  return useQuery({
    queryKey: developmentQueryKey(teamId ?? '', playerId, seasonId),
    queryFn: () => fetchDevelopment(teamId as string, playerId, seasonId),
    enabled: Boolean(teamId && playerId),
  });
}

/**
 * Notes after the first page, which arrives with the development view: pass
 * that page's `nextCursor` as `firstCursor`. The query stays idle until
 * `requested` (the user asked for older notes) and while there is no cursor.
 */
export function useNotes(teamId: string, playerId: string, section: NoteSection, firstCursor: string | null, requested: boolean) {
  return useInfiniteQuery({
    queryKey: [...playerKey(teamId, playerId), 'notes', section, firstCursor],
    queryFn: ({ pageParam }) => fetchNotesPage(teamId, playerId, section, pageParam),
    initialPageParam: firstCursor ?? undefined,
    getNextPageParam: (page: NotesPage) => page.nextCursor ?? undefined,
    enabled: requested && firstCursor !== null,
  });
}

/** The players a player or parent login can open (self and children), for More → Goals. */
export function useDevelopmentPlayers() {
  return useQuery({ queryKey: ['development-players'], queryFn: () => fetchDevelopmentPlayers() });
}

export type { PersonalGoal };

/** Every write for one player's Goals & notes screen; each refreshes the screen's queries. */
export function useDevelopmentMutations(teamId: string, playerId: string, playerUserId: string | null) {
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: playerKey(teamId, playerId) });
  const personalUser = playerUserId ?? '';
  return {
    createSeasonGoal: useMutation({ mutationFn: (goal: NewSeasonGoal) => createSeasonGoal(teamId, playerId, goal), onSettled: refresh }),
    updateSeasonGoal: useMutation({
      mutationFn: (v: { goalId: string; changes: SeasonGoalChanges }) => updateSeasonGoal(teamId, playerId, v.goalId, v.changes),
      onSettled: refresh,
    }),
    deleteSeasonGoal: useMutation({ mutationFn: (goalId: string) => deleteSeasonGoal(teamId, playerId, goalId), onSettled: refresh }),
    moveSeasonGoal: useMutation({
      mutationFn: (v: { goalId: string; direction: 'up' | 'down' }) => moveSeasonGoal(teamId, playerId, v.goalId, v.direction),
      onSettled: refresh,
    }),
    createNote: useMutation({ mutationFn: (note: NewNote) => createNote(teamId, playerId, note), onSettled: refresh }),
    updateNote: useMutation({
      mutationFn: (v: { noteId: string; changes: { expectedUpdatedAt: string; body: string } }) => updateNote(teamId, playerId, v.noteId, v.changes),
      onSettled: refresh,
    }),
    deleteNote: useMutation({ mutationFn: (noteId: string) => deleteNote(teamId, playerId, noteId), onSettled: refresh }),
    createPersonalGoal: useMutation({ mutationFn: (goal: NewPersonalGoal) => createPersonalGoal(personalUser, goal), onSettled: refresh }),
    updatePersonalGoal: useMutation({
      mutationFn: (v: { goalId: string; changes: PersonalGoalChanges }) => updatePersonalGoal(personalUser, v.goalId, v.changes),
      onSettled: refresh,
    }),
    deletePersonalGoal: useMutation({ mutationFn: (goalId: string) => deletePersonalGoal(personalUser, goalId), onSettled: refresh }),
    setPersonalGoalsHidden: useMutation({ mutationFn: (hidden: boolean) => setPersonalGoalsHidden(personalUser, teamId, hidden), onSettled: refresh }),
  };
}
