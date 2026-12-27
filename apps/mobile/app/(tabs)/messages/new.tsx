import { useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, ScrollView, Text, TextInput, View } from 'react-native';
import { Stack, router } from 'expo-router';
import { useMutation } from '@tanstack/react-query';
import { Button, EmptyState, ErrorState, FormField, SegmentedControl } from '@baseball/ui';
import { CHANNEL_ALWAYS_INCLUDED, CHANNEL_MEMBERSHIP_OPTIONS, Feature, isHeadCoachOrAdRole, type ChannelMembership } from '@baseball/shared';
import { useCan, useRole } from '../../../src/providers/RoleProvider';
import { useSyncContext } from '../../../src/providers/SyncProvider';
import { createChannel, useChannelCandidates, type NewChannelFields } from '../../../src/features/messaging/messaging-api';
import { PeoplePicker } from '../../../src/features/messaging/PeoplePicker';
import { describeApiError } from '../../../src/lib/api-client';
import { useKeyboardAppearance, useThemeColors } from '../../../src/theme/ThemeScope';

const inputClass = 'border border-gray-300 rounded-lg px-3 py-2.5 text-gray-900 bg-white text-base';

/**
 * A coach adds a channel to the active team (the web New Channel form):
 * announcements, coach-posted, need a plan with team announcements; topic
 * channels, open to everyone, a plan with topic channels. The whole
 * team joins, or only the people picked.
 */
export default function NewChannelScreen() {
  const colors = useThemeColors();
  const keyboardAppearance = useKeyboardAppearance();
  const { activeTeam } = useRole();
  const isCoach = useCan('team.coach');
  const canTopics = useCan(Feature.TOPIC_CHANNELS);
  const canAnnouncements = useCan(Feature.ANNOUNCEMENT_CHANNELS);
  const { triggerSync } = useSyncContext();
  const [chosenType, setChannelType] = useState<NewChannelFields['channelType']>('topic');
  // Plan access can arrive after the first render (or go, on a team switch):
  // with only one type on the plan, that is the choice.
  const channelType = !canTopics ? 'announcement' : !canAnnouncements ? 'topic' : chosenType;
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [membership, setMembership] = useState<ChannelMembership>('everyone');
  const [picked, setPicked] = useState<string[]>([]);
  const candidates = useChannelCandidates(isCoach && membership === 'chosen' ? activeTeam?.teamId : undefined);
  const people = (candidates.data?.people ?? []).filter((person) => !isHeadCoachOrAdRole(person.role));
  // Only people still on the list: the active team can change under the form.
  const picks = picked.filter((id) => people.some((person) => person.userId === id));
  const [problem, setProblem] = useState<string | null>(null);

  const create = useMutation({
    mutationFn: (fields: NewChannelFields) => createChannel(activeTeam?.teamId ?? '', fields),
    // Pull it onto the device, then open it.
    onSuccess: async ({ channelId }) => {
      await triggerSync();
      router.replace({ pathname: '/(tabs)/messages/[channelId]', params: { channelId } });
    },
  });

  if (!activeTeam || !isCoach) {
    return (
      <View className="flex-1 bg-gray-50">
        <Stack.Screen options={{ title: 'New channel' }} />
        <EmptyState title="Coaches only" message="Only coaches can create channels." />
      </View>
    );
  }

  if (!canTopics && !canAnnouncements) {
    return (
      <View className="flex-1 bg-gray-50">
        <Stack.Screen options={{ title: 'New channel' }} />
        <EmptyState title="Not on this plan" message="This team's plan doesn't include new channels." />
      </View>
    );
  }

  const typeOptions = [
    ...(canTopics ? [{ value: 'topic' as const, label: 'Topic' }] : []),
    ...(canAnnouncements ? [{ value: 'announcement' as const, label: 'Announcement' }] : []),
  ];

  const submit = () => {
    if (!name.trim()) {
      setProblem('Channel name is required.');
      return;
    }
    setProblem(null);
    create.mutate({ channelType, name: name.trim(), description: description.trim() || null, membership, memberIds: membership === 'chosen' ? picks : [] });
  };

  return (
    <KeyboardAvoidingView className="flex-1 bg-gray-50" behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Stack.Screen options={{ title: 'New channel' }} />
      <ScrollView contentContainerStyle={{ padding: 16 }} keyboardShouldPersistTaps="handled">
        {typeOptions.length > 1 && (
          <View className="mb-4">
            <SegmentedControl options={typeOptions} value={channelType} onChange={setChannelType} testID="channel-type" />
          </View>
        )}
        <Text className="text-sm text-gray-500 mb-4">
          {channelType === 'announcement'
            ? 'Coaches post; everyone else in it reads.'
            : 'Open discussion — everyone in it can post.'}
        </Text>
        <FormField label="Name" required>
          <TextInput
            accessibilityLabel="Channel name"
            className={inputClass}
            value={name}
            onChangeText={setName}
            placeholder="e.g. Pitchers"
            placeholderTextColor={colors['fg-subtle']}
            keyboardAppearance={keyboardAppearance}
            maxLength={80}
          />
        </FormField>
        <FormField label="Description">
          <TextInput
            accessibilityLabel="Description"
            className={inputClass}
            value={description}
            onChangeText={setDescription}
            placeholder="What's it for?"
            placeholderTextColor={colors['fg-subtle']}
            keyboardAppearance={keyboardAppearance}
            maxLength={300}
          />
        </FormField>
        <FormField label="Who joins" hint={CHANNEL_MEMBERSHIP_OPTIONS.find((option) => option.value === membership)?.hint}>
          <SegmentedControl options={CHANNEL_MEMBERSHIP_OPTIONS} value={membership} onChange={setMembership} testID="channel-membership" />
        </FormField>
        {membership === 'chosen' && (
          <View className="mb-4">
            <Text className="text-sm text-gray-500 mb-2">{CHANNEL_ALWAYS_INCLUDED}</Text>
            {candidates.data ? (
              <PeoplePicker
                people={people}
                selected={picks}
                onChange={setPicked}
              />
            ) : candidates.error ? (
              <ErrorState message={describeApiError(candidates.error)} onRetry={() => void candidates.refetch()} />
            ) : (
              <ActivityIndicator />
            )}
          </View>
        )}
        {(problem ?? create.error) && (
          <Text accessibilityRole="alert" className="text-sm text-red-700 mb-3">
            {problem ?? describeApiError(create.error)}
          </Text>
        )}
        <Button label="Create channel" size="lg" loading={create.isPending} onPress={submit} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
