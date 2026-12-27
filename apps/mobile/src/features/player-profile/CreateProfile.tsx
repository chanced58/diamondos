import { useState } from 'react';
import { ScrollView, Text, TextInput, View } from 'react-native';
import { Button, FormField } from '@baseball/ui';
import { describeApiError } from '../../lib/api-client';
import { useKeyboardAppearance } from '../../theme/ThemeScope';
import { useProfileMutations } from './profile-api';

/** A Player Pro player's first step: pick the handle and create a private profile. */
export function CreateProfile({ userId, suggestedHandle }: { userId: string; suggestedHandle: string }) {
  const [handle, setHandle] = useState(suggestedHandle);
  const { create } = useProfileMutations(userId);
  const keyboardAppearance = useKeyboardAppearance();
  return (
    <ScrollView className="flex-1 bg-gray-50" contentContainerStyle={{ padding: 16 }} keyboardShouldPersistTaps="handled">
      <Text accessibilityRole="header" className="text-lg font-semibold text-gray-900">Create your recruiting profile</Text>
      <Text className="text-sm text-gray-600 mt-1 mb-4">
        Your measurables, stats and video in one page for college coaches. It stays private until you publish it.
      </Text>
      <FormField label="Handle" hint="The end of your page's address: 3–32 lowercase letters, numbers, - or _.">
        <TextInput
          keyboardAppearance={keyboardAppearance}
          accessibilityLabel="Handle"
          className="border border-gray-300 rounded-lg px-3 py-2.5 text-gray-900 bg-white text-base"
          value={handle}
          onChangeText={(value) => {
            create.reset();
            setHandle(value);
          }}
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="off"
          maxLength={32}
        />
      </FormField>
      {create.isError && (
        <View className="bg-red-50 border border-red-200 rounded-lg px-3 py-2 mb-3">
          <Text accessibilityRole="alert" className="text-sm text-red-700">{describeApiError(create.error)}</Text>
        </View>
      )}
      <Button label="Create profile" size="lg" loading={create.isPending} disabled={!handle.trim()} onPress={() => create.mutate(handle)} />
    </ScrollView>
  );
}
