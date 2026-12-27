import { Alert, ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useMutation } from '@tanstack/react-query';
import { ListRow } from '@baseball/ui';
import { CHANNEL_MEMBERSHIP_OPTIONS, channelRemoveConfirm, type ManagedChannelMember } from '@baseball/shared';
import { ChannelMembersGate, useChannelChanged } from '../../../../../src/features/messaging/ChannelMembersGate';
import { personName, personRole } from '../../../../../src/features/messaging/PeoplePicker';
import { removeChannelMember } from '../../../../../src/features/messaging/messaging-api';
import { ListGroup } from '../../../../../src/features/navigation/ListGroup';
import { describeApiError } from '../../../../../src/lib/api-client';

/** Who is in a channel, for the coaches in it (the web Members page). */
export default function ChannelMembersScreen() {
  const { channelId = '' } = useLocalSearchParams<{ channelId: string }>();
  const changed = useChannelChanged(channelId);
  const remove = useMutation({
    mutationFn: (userId: string) => removeChannelMember(channelId, userId),
    onSettled: changed,
    onError: (error) => Alert.alert('Could not remove them', describeApiError(error)),
  });

  const confirmRemove = (member: ManagedChannelMember, channelName: string) =>
    Alert.alert('Remove from channel?', channelRemoveConfirm(personName(member), channelName), [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: () => remove.mutate(member.userId) },
    ]);

  return (
    <ChannelMembersGate channelId={channelId}>
      {(data) => (
        <ScrollView className="flex-1 bg-gray-50" contentContainerStyle={{ padding: 16, paddingBottom: 48 }}>
          <View className="mb-6">
            <ListGroup>
              <ListRow
                title="Add people"
                onPress={() => router.push({ pathname: '/(tabs)/messages/manage/[channelId]/add', params: { channelId } })}
              />
              <ListRow
                title="Edit channel"
                subtitle={CHANNEL_MEMBERSHIP_OPTIONS.find((option) => option.value === data.membership)?.label}
                onPress={() => router.push({ pathname: '/(tabs)/messages/manage/[channelId]/edit', params: { channelId } })}
              />
            </ListGroup>
          </View>
          <Text className="text-sm text-gray-500 mb-2">
            {data.members.length} {data.members.length === 1 ? 'member' : 'members'}
          </Text>
          <ListGroup>
            {data.members.map((member) => (
              <ListRow
                key={member.userId}
                title={personName(member)}
                subtitle={personRole(member.role) || undefined}
                right={
                  member.canRemove ? (
                    <TouchableOpacity
                      accessibilityRole="button"
                      accessibilityLabel={`Remove ${personName(member)}`}
                      accessibilityState={{ disabled: remove.isPending }}
                      disabled={remove.isPending}
                      hitSlop={8}
                      onPress={() => confirmRemove(member, data.name)}
                    >
                      <Text className="text-sm font-semibold text-red-600">Remove</Text>
                    </TouchableOpacity>
                  ) : (
                    <Text className="text-sm text-gray-500">{member.isPlatformAdmin ? 'Platform admin' : 'Always included'}</Text>
                  )
                }
              />
            ))}
          </ListGroup>
        </ScrollView>
      )}
    </ChannelMembersGate>
  );
}
