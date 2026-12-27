import { z } from 'zod';
import { useQuery } from '@tanstack/react-query';
import {
  channelCandidatesResponseSchema,
  channelDetailResponseSchema,
  channelMembersResponseSchema,
  dmCandidatesResponseSchema,
  type ChannelDetailResponse,
  type ChannelMembersResponse,
  type CreateTeamChannelInput,
  type DmCandidatesResponse,
  type UpdateChannelInput,
} from '@baseball/shared';
import { apiClient, type ApiClient } from '../../lib/api-client';

/**
 * Team channel actions the web does with the service role
 * (`/api/m/v1/channels/:id`, `/messages/:id`, `/teams/:teamId/channels|
 * direct-messages|dm-candidates`). Online-only. Messages themselves stay in
 * WatermelonDB: these change the server, then a sync brings the change in.
 */

export type ChannelChanges = Omit<UpdateChannelInput, 'channelId'>;
export type NewChannelFields = Omit<CreateTeamChannelInput, 'teamId'>;

const channelPath = (channelId: string) => `/channels/${encodeURIComponent(channelId)}`;
const teamPath = (teamId: string) => `/teams/${encodeURIComponent(teamId)}`;
const channelIdResult = z.object({ channelId: z.string() });

export const channelDetailQueryKey = (channelId: string) => ['channels', channelId] as const;
/** Under the channel's own key, so refreshing the channel refreshes its members. */
export const channelMembersQueryKey = (channelId: string) => [...channelDetailQueryKey(channelId), 'members'] as const;
export const dmCandidatesQueryKey = (teamId: string) => ['teams', teamId, 'dm-candidates'] as const;

/** Leaves the channel unread: the thread marks the messages it shows (`useChannelOpen`). */
export function fetchChannelDetail(channelId: string, client: ApiClient = apiClient): Promise<ChannelDetailResponse> {
  return client.get(`${channelPath(channelId)}?markRead=false`, channelDetailResponseSchema);
}

export function deleteChannel(channelId: string, client: ApiClient = apiClient) {
  return client.delete(channelPath(channelId), channelIdResult);
}

export function deleteMessage(messageId: string, client: ApiClient = apiClient) {
  return client.delete(`/messages/${encodeURIComponent(messageId)}`, z.object({ messageId: z.string() }));
}

export function createChannel(teamId: string, fields: NewChannelFields, client: ApiClient = apiClient) {
  return client.post(`${teamPath(teamId)}/channels`, fields, channelIdResult);
}

export function fetchDmCandidates(teamId: string, client: ApiClient = apiClient): Promise<DmCandidatesResponse> {
  return client.get(`${teamPath(teamId)}/dm-candidates`, dmCandidatesResponseSchema);
}

export function startDirectMessage(teamId: string, targetUserId: string, client: ApiClient = apiClient) {
  return client.post(`${teamPath(teamId)}/direct-messages`, { targetUserId }, channelIdResult);
}

export function useChannelDetail(channelId: string) {
  return useQuery({
    queryKey: channelDetailQueryKey(channelId),
    queryFn: () => fetchChannelDetail(channelId),
    enabled: channelId.length > 0,
  });
}

export function useDmCandidates(teamId: string | undefined) {
  return useQuery({
    queryKey: dmCandidatesQueryKey(teamId ?? ''),
    queryFn: () => fetchDmCandidates(teamId ?? ''),
    enabled: Boolean(teamId),
  });
}

/** Who is in a channel and who could be added; only for the coaches in it. */
export function fetchChannelMembers(channelId: string, client: ApiClient = apiClient): Promise<ChannelMembersResponse> {
  return client.get(`${channelPath(channelId)}/members`, channelMembersResponseSchema);
}

export function addChannelMembers(channelId: string, userIds: string[], client: ApiClient = apiClient) {
  return client.post(`${channelPath(channelId)}/members`, { userIds }, channelIdResult);
}

export function removeChannelMember(channelId: string, userId: string, client: ApiClient = apiClient) {
  return client.delete(`${channelPath(channelId)}/members/${encodeURIComponent(userId)}`, channelIdResult);
}

export function updateChannel(channelId: string, changes: ChannelChanges, client: ApiClient = apiClient) {
  return client.patch(channelPath(channelId), changes, channelIdResult);
}

export function useChannelMembers(channelId: string) {
  return useQuery({
    queryKey: channelMembersQueryKey(channelId),
    queryFn: () => fetchChannelMembers(channelId),
    enabled: channelId.length > 0,
  });
}

/** The people a coach picks from for a new channel. */
export function useChannelCandidates(teamId: string | undefined) {
  return useQuery({
    queryKey: ['teams', teamId ?? '', 'channel-candidates'],
    queryFn: () => apiClient.get(`${teamPath(teamId ?? '')}/channel-candidates`, channelCandidatesResponseSchema),
    enabled: Boolean(teamId),
  });
}
