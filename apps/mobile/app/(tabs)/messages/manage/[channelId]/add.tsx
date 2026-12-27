import { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useMutation } from '@tanstack/react-query';
import { Button } from '@baseball/ui';
import { CHANNEL_ADD_NOTE } from '@baseball/shared';
import { ChannelMembersGate, useChannelChanged } from '../../../../../src/features/messaging/ChannelMembersGate';
import { PeoplePicker } from '../../../../../src/features/messaging/PeoplePicker';
import { addChannelMembers } from '../../../../../src/features/messaging/messaging-api';
import { describeApiError } from '../../../../../src/lib/api-client';

/** Pick team members to add to a channel. */
export default function AddChannelMembersScreen() {
  const { channelId = '' } = useLocalSearchParams<{ channelId: string }>();
  const [picked, setPicked] = useState<string[]>([]);
  const changed = useChannelChanged(channelId);
  const add = useMutation({
    mutationFn: (userIds: string[]) => addChannelMembers(channelId, userIds),
    onSuccess: () => router.back(),
    onSettled: changed,
  });

  return (
    <ChannelMembersGate channelId={channelId}>
      {({ candidates }) => {
        // Someone picked may have been added, or have left the team, since.
        const adding = picked.filter((id) => candidates.some((person) => person.userId === id));
        return (
          <View className="flex-1 bg-gray-50">
            <ScrollView contentContainerStyle={{ padding: 16 }}>
              <Text className="text-sm text-gray-500 mb-3">{CHANNEL_ADD_NOTE}</Text>
              <PeoplePicker people={candidates} selected={adding} onChange={setPicked} />
            </ScrollView>
            <View className="p-4 border-t border-gray-200 bg-white">
              {add.error && (
                <Text accessibilityRole="alert" className="text-sm text-red-700 mb-3">{describeApiError(add.error)}</Text>
              )}
              <Button
                label={`Add ${adding.length} ${adding.length === 1 ? 'person' : 'people'}`}
                size="lg"
                disabled={adding.length === 0}
                loading={add.isPending}
                onPress={() => add.mutate(adding)}
              />
            </View>
          </View>
        );
      }}
    </ChannelMembersGate>
  );
}
