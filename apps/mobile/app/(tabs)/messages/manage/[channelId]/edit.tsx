import { useState } from 'react';
import { Alert, ScrollView, Text, TextInput, TouchableOpacity } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useMutation } from '@tanstack/react-query';
import { Button, FormField, SegmentedControl } from '@baseball/ui';
import { CHANNEL_MEMBERSHIP_OPTIONS, CHANNEL_WHOLE_TEAM_CONFIRM, type ChannelMembersResponse } from '@baseball/shared';
import { ChannelMembersGate, useChannelChanged } from '../../../../../src/features/messaging/ChannelMembersGate';
import { removeChannelLocally } from '../../../../../src/features/messaging/local-channel';
import { deleteChannel, updateChannel, type ChannelChanges } from '../../../../../src/features/messaging/messaging-api';
import { describeApiError } from '../../../../../src/lib/api-client';
import { KeyboardAvoidingScreen } from '../../../../../src/navigation/KeyboardAvoidingScreen';
import { useKeyboardAppearance } from '../../../../../src/theme/ThemeScope';

const inputClass = 'border border-gray-300 rounded-lg px-3 py-2.5 text-gray-900 bg-white text-base';

/** A channel's name, description and who joins it, and deleting it. */
export default function EditChannelScreen() {
  const { channelId = '' } = useLocalSearchParams<{ channelId: string }>();
  return <ChannelMembersGate channelId={channelId}>{(data) => <EditChannelForm channel={data} />}</ChannelMembersGate>;
}

function EditChannelForm({ channel }: { channel: ChannelMembersResponse }) {
  const keyboardAppearance = useKeyboardAppearance();
  const { channelId } = channel;
  // What the form opened with: a refresh meanwhile must not read as this coach's edit.
  const [opened] = useState(channel);
  const [name, setName] = useState(opened.name);
  const [description, setDescription] = useState(opened.description ?? '');
  const [membership, setMembership] = useState(opened.membership);
  const [problem, setProblem] = useState<string | null>(null);
  const changed = useChannelChanged(channelId);

  const save = useMutation({
    mutationFn: (changes: ChannelChanges) => updateChannel(channelId, changes),
    onSuccess: () => router.back(),
    onSettled: changed,
  });
  const remove = useMutation({
    mutationFn: () => deleteChannel(channelId),
    onSuccess: async () => {
      await removeChannelLocally(channelId).catch((err) =>
        console.warn(`Could not remove channel ${channelId} locally; the next deletion check will`, err),
      );
      router.dismissTo('/(tabs)/messages');
    },
    onError: (error) => Alert.alert('Could not delete the channel', describeApiError(error)),
  });

  const submit = () => {
    if (!name.trim()) {
      setProblem('Channel name is required.');
      return;
    }
    setProblem(null);
    const changes: ChannelChanges = {};
    if (name.trim() !== opened.name) changes.name = name.trim();
    if (description.trim() !== (opened.description ?? '')) changes.description = description.trim();
    if (membership !== opened.membership) changes.membership = membership;
    if (Object.keys(changes).length === 0) {
      router.back();
      return;
    }
    if (changes.membership !== 'everyone') {
      save.mutate(changes);
      return;
    }
    Alert.alert('Add the whole team?', CHANNEL_WHOLE_TEAM_CONFIRM, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Add everyone', onPress: () => save.mutate(changes) },
    ]);
  };

  const confirmDelete = () =>
    Alert.alert(`Delete ${opened.name}?`, 'Its messages are deleted for everyone.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => remove.mutate() },
    ]);

  return (
    <KeyboardAvoidingScreen className="flex-1 bg-gray-50">
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 48 }} keyboardShouldPersistTaps="handled">
        <FormField label="Name" required>
          <TextInput accessibilityLabel="Channel name" className={inputClass} value={name} onChangeText={setName} keyboardAppearance={keyboardAppearance} maxLength={80} />
        </FormField>
        <FormField label="Description">
          <TextInput accessibilityLabel="Description" className={inputClass} value={description} onChangeText={setDescription} keyboardAppearance={keyboardAppearance} maxLength={300} />
        </FormField>
        <FormField label="Who joins" hint={CHANNEL_MEMBERSHIP_OPTIONS.find((option) => option.value === membership)?.hint}>
          <SegmentedControl options={CHANNEL_MEMBERSHIP_OPTIONS} value={membership} onChange={setMembership} testID="channel-membership" />
        </FormField>
        {(problem ?? save.error) && (
          <Text accessibilityRole="alert" className="text-sm text-red-700 mb-3">{problem ?? describeApiError(save.error)}</Text>
        )}
        <Button label="Save" size="lg" loading={save.isPending} disabled={remove.isPending} onPress={submit} />
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityState={{ disabled: remove.isPending || save.isPending }}
          disabled={remove.isPending || save.isPending}
          onPress={confirmDelete}
          className="mt-8 items-center py-3"
        >
          <Text className="text-base font-semibold text-red-600">Delete channel</Text>
        </TouchableOpacity>
      </ScrollView>
    </KeyboardAvoidingScreen>
  );
}
