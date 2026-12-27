import type { ReactElement } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { ErrorState } from '@baseball/ui';
import type { ChannelMembersResponse } from '@baseball/shared';
import { describeApiError, isApiError } from '../../lib/api-client';
import { useSyncContext } from '../../providers/SyncProvider';
import { channelDetailQueryKey, useChannelMembers } from './messaging-api';

/** Loads a channel's members for one of its management screens, or says why it can't. */
export function ChannelMembersGate({
  channelId,
  children,
}: {
  channelId: string;
  children: (data: ChannelMembersResponse) => ReactElement;
}) {
  const query = useChannelMembers(channelId);
  // A list loaded earlier stays up offline, not once the server says it isn't this user's to see.
  const refused = isApiError(query.error) && ['unauthenticated', 'forbidden', 'not_found'].includes(query.error.kind);
  if (query.data && !refused) return children(query.data);
  return (
    <View className="flex-1 bg-gray-50 justify-center">
      {query.isPending ? (
        <ActivityIndicator />
      ) : (
        <ErrorState message={describeApiError(query.error)} onRetry={() => void query.refetch()} />
      )}
    </View>
  );
}

/** After a change: refresh the channel and its members, and bring the change to the device. */
export function useChannelChanged(channelId: string): () => Promise<void> {
  const queryClient = useQueryClient();
  const { triggerSync } = useSyncContext();
  return async () => {
    await queryClient.invalidateQueries({ queryKey: channelDetailQueryKey(channelId) });
    void triggerSync();
  };
}
