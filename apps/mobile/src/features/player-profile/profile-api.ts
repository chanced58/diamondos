import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  careerStatsResponseSchema,
  playerProfileResponseSchema,
  type CareerStatsResponse,
  type PlayerProfileFields,
  type PlayerProfileResponse,
} from '@baseball/shared';
import { apiClient, type ApiClient } from '../../lib/api-client';

/**
 * A player login's recruiting profile through `/api/m/v1/players/:userId/{profile,career-stats}`,
 * the web's My Profile. Online-only: no WatermelonDB mirror.
 */

/** Career stats replay every game the player was in. */
const CAREER_STATS_TIMEOUT_MS = 45_000;

const playerPath = (userId: string) => `/players/${encodeURIComponent(userId)}`;
const profileKey = (userId: string) => ['player-profile', userId] as const;

export function fetchProfile(userId: string, client: ApiClient = apiClient): Promise<PlayerProfileResponse> {
  return client.get(`${playerPath(userId)}/profile`, playerProfileResponseSchema);
}

export function fetchCareerStats(userId: string, client: ApiClient = apiClient): Promise<CareerStatsResponse> {
  return client.request(`${playerPath(userId)}/career-stats`, {
    schema: careerStatsResponseSchema,
    timeoutMs: CAREER_STATS_TIMEOUT_MS,
  });
}

export type ProfileChanges = PlayerProfileFields & { expectedUpdatedAt: string };

export const createProfile = (userId: string, handle: string, client: ApiClient = apiClient) =>
  client.post(`${playerPath(userId)}/profile`, { handle });

export const updateProfile = (userId: string, changes: ProfileChanges, client: ApiClient = apiClient) =>
  client.patch(`${playerPath(userId)}/profile`, changes);

export const setProfilePublic = (userId: string, isPublic: boolean, client: ApiClient = apiClient) =>
  client.put(`${playerPath(userId)}/profile/visibility`, { isPublic });

export function useProfile(userId: string) {
  return useQuery({ queryKey: profileKey(userId), queryFn: () => fetchProfile(userId), enabled: Boolean(userId) });
}

export function useCareerStats(userId: string) {
  return useQuery({
    queryKey: ['player-career-stats', userId],
    queryFn: () => fetchCareerStats(userId),
    enabled: Boolean(userId),
  });
}

/** Each write refreshes the profile, refused ones too: a stale edit means it changed on the web. */
export function useProfileMutations(userId: string) {
  const queryClient = useQueryClient();
  const onSettled = () => queryClient.invalidateQueries({ queryKey: profileKey(userId) });
  return {
    create: useMutation({ mutationFn: (handle: string) => createProfile(userId, handle), onSettled }),
    update: useMutation({ mutationFn: (changes: ProfileChanges) => updateProfile(userId, changes), onSettled }),
    setPublic: useMutation({ mutationFn: (isPublic: boolean) => setProfilePublic(userId, isPublic), onSettled }),
  };
}
