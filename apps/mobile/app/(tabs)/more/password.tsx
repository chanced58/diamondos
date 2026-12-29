import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, Text, TextInput } from 'react-native';
import { Button, FormField } from '@baseball/ui';
import { MIN_PASSWORD_LENGTH, newPasswordProblem, setPasswordErrorMessage } from '@baseball/shared';
import { getSupabaseClient } from '../../../src/lib/supabase';
import { useKeyboardAppearance } from '../../../src/theme/ThemeScope';

const inputClass = 'border border-gray-300 rounded-lg px-3 py-2.5 text-gray-900 bg-white text-base';

/**
 * Set or change the password for email/password sign-in. Direct to Supabase
 * Auth, as the web Settings → Password page does; the same password works
 * on the web and in the app.
 */
export default function PasswordScreen() {
  const keyboardAppearance = useKeyboardAppearance();
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  async function save() {
    const problem = newPasswordProblem(password, confirmation);
    if (problem) {
      setError(problem);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const { error: updateError } = await getSupabaseClient().auth.updateUser({ password });
      if (updateError) {
        if (updateError.code !== 'same_password' && updateError.code !== 'weak_password') {
          console.warn('password: updateUser failed', updateError.status, updateError.code, updateError.message);
        }
        setError(setPasswordErrorMessage(updateError));
      } else {
        setSaved(true);
        setPassword('');
        setConfirmation('');
      }
    } catch (err) {
      console.warn('password: updateUser threw', err);
      setError('Couldn’t reach InningLink. Check your connection and try again.');
    }
    setSaving(false);
  }

  const edit = (setter: (value: string) => void) => (value: string) => {
    setSaved(false);
    setError(null);
    setter(value);
  };

  return (
    <KeyboardAvoidingView className="flex-1" behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={96}>
      <ScrollView className="flex-1 bg-gray-50" contentContainerStyle={{ padding: 16, paddingBottom: 48 }} keyboardShouldPersistTaps="handled">
        <Text className="text-sm text-gray-600 mb-4">
          Sign in with your email and a password, here and on the web. Setting one replaces any password you had.
          You can still sign in with an email link.
        </Text>
        <FormField label="New password" hint={`At least ${MIN_PASSWORD_LENGTH} characters.`}>
          <TextInput
            keyboardAppearance={keyboardAppearance}
            accessibilityLabel="New password"
            className={inputClass}
            value={password}
            onChangeText={edit(setPassword)}
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="new-password"
            textContentType="newPassword"
          />
        </FormField>
        <FormField label="Confirm new password">
          <TextInput
            keyboardAppearance={keyboardAppearance}
            accessibilityLabel="Confirm new password"
            className={inputClass}
            value={confirmation}
            onChangeText={edit(setConfirmation)}
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="new-password"
            textContentType="newPassword"
          />
        </FormField>
        {error && (
          <Text accessibilityRole="alert" className="text-sm text-red-700 mb-3">
            {error}
          </Text>
        )}
        {saved && (
          <Text accessibilityRole="text" className="text-sm text-green-700 mb-3">
            Password saved. Use it to sign in from now on.
          </Text>
        )}
        <Button
          label="Save password"
          size="lg"
          loading={saving}
          disabled={!password || !confirmation}
          onPress={() => void save()}
        />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
