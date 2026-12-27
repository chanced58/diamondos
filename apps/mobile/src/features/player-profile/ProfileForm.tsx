import { useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, ScrollView, Text, TextInput, View, type TextInputProps } from 'react-native';
import { Button, FormField, SectionHeader } from '@baseball/ui';
import type { PlayerProfileFields } from '@baseball/shared';
import { useKeyboardAppearance, useThemeColors } from '../../theme/ThemeScope';
import { useDiscardGuard } from '../forms/use-discard-guard';
import { mergeDraft, toProfileFields, type ProfileFormValues } from './profile-form-model';

const inputClass = 'border border-gray-300 rounded-lg px-3 py-2.5 text-gray-900 bg-white text-base';

interface ProfileFormProps {
  initialValues: ProfileFormValues;
  saving: boolean;
  /** The server's refusal, shown until the player changes something. */
  saveError: string | null;
  /** Once saved, leaving no longer asks to discard. */
  saved: boolean;
  onSubmit: (fields: PlayerProfileFields) => void;
  /** Given when the save was refused because the profile changed: fetches the latest, or null when it can't. */
  loadLatest: (() => Promise<ProfileFormValues | null>) | null;
}

/** The recruiting profile's details, the web form's fields. */
export function ProfileForm({ initialValues, saving, saveError, saved, onSubmit, loadLatest }: ProfileFormProps) {
  // The saved version the draft started from; moves on when the latest is loaded.
  const [opened, setOpened] = useState(initialValues);
  const [values, setValues] = useState(initialValues);
  const [loadingLatest, setLoadingLatest] = useState(false);
  const [mergeNote, setMergeNote] = useState<string | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState<ProfileFormValues | null>(null);
  const keyboardAppearance = useKeyboardAppearance();
  const colors = useThemeColors();

  useDiscardGuard(!saved && JSON.stringify(values) !== JSON.stringify(opened));

  const submit = () => {
    const result = toProfileFields(values);
    if ('error' in result) {
      setValidationError(result.error);
      return;
    }
    setValidationError(null);
    setMergeNote(null);
    setSubmitted(values);
    onSubmit(result.fields);
  };

  const reconcile = async (load: () => Promise<ProfileFormValues | null>) => {
    setLoadingLatest(true);
    const latest = await load();
    setLoadingLatest(false);
    if (!latest) {
      Alert.alert("Couldn't load the latest profile", 'Your edits are still here. Check your connection and try again.');
      return;
    }
    const { values: merged, overlapping } = mergeDraft(opened, values, latest);
    setOpened(latest);
    setValues(merged);
    setMergeNote(
      overlapping.length === 0
        ? 'Loaded the latest profile and kept your edits. Save when you’re ready.'
        : `Loaded the latest profile and kept your edits. These were also changed by someone else, and saving replaces their version: ${overlapping.join(', ')}.`,
    );
  };

  const field = (key: keyof ProfileFormValues, label: string, props: TextInputProps = {}, hint?: string) => (
    <FormField label={label} hint={hint}>
      <TextInput
        keyboardAppearance={keyboardAppearance}
        placeholderTextColor={colors['fg-subtle']}
        accessibilityLabel={label}
        className={`${inputClass} ${props.multiline ? 'min-h-[96px]' : ''}`}
        textAlignVertical={props.multiline ? 'top' : undefined}
        value={values[key]}
        // Saving goes back to the profile, so text typed meanwhile would be lost.
        editable={!saving && !loadingLatest}
        onChangeText={(text) => {
          setValidationError(null);
          setValues((current) => ({ ...current, [key]: text }));
        }}
        autoComplete="off"
        {...props}
      />
    </FormField>
  );
  const whole: TextInputProps = { keyboardType: 'number-pad', maxLength: 5 };
  const decimal: TextInputProps = { keyboardType: 'decimal-pad', maxLength: 5 };

  const error = validationError ?? (submitted === values ? saveError : null);
  return (
    <KeyboardAvoidingView className="flex-1" behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={96}>
      <ScrollView className="flex-1 bg-gray-50" contentContainerStyle={{ padding: 16, paddingTop: 0, paddingBottom: 48 }} keyboardShouldPersistTaps="handled">
        <SectionHeader title="Profile" />
        {field('handle', 'Handle', { autoCapitalize: 'none', autoCorrect: false, maxLength: 32 }, "The end of your page's address. Changing it breaks links you've already shared.")}
        {field('headline', 'Headline', { placeholder: 'SS · 2027 · Diamond Prep HS' })}
        {field('bio', 'Bio', { multiline: true })}

        <SectionHeader title="Measurables" />
        <Pair left={field('heightInches', 'Height (in)', whole)} right={field('weightLbs', 'Weight (lb)', whole)} />
        <Pair left={field('sixtyYardDashSeconds', '60-yard (sec)', decimal)} right={field('popTimeSeconds', 'Pop time (sec)', decimal)} />
        <Pair left={field('exitVelocityMph', 'Exit velo (mph)', whole)} right={field('pitchVelocityMph', 'Pitch velo (mph)', whole)} />

        <SectionHeader title="Academics" />
        {field('gpa', 'GPA', decimal)}
        <Pair left={field('satScore', 'SAT', whole)} right={field('actScore', 'ACT', whole)} />
        {field('targetMajors', 'Target majors', { multiline: true }, 'One per line.')}

        <SectionHeader title="Achievements" />
        {field('achievements', 'Achievements', { multiline: true }, 'One per line.')}

        {error && (
          <View className="bg-red-50 border border-red-200 rounded-lg px-3 py-2 mb-3">
            <Text accessibilityRole="alert" className="text-sm text-red-700">{error}</Text>
          </View>
        )}
        {error && loadLatest && !validationError && (
          <View className="mb-3">
            <Button label="Load the latest, keep my edits" variant="secondary" loading={loadingLatest} onPress={() => void reconcile(loadLatest)} />
          </View>
        )}
        {mergeNote && (
          <View className="bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mb-3">
            <Text accessibilityRole="alert" className="text-sm text-amber-900">{mergeNote}</Text>
          </View>
        )}
        <Button label="Save profile" size="lg" loading={saving} disabled={loadingLatest} onPress={submit} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function Pair({ left, right }: { left: React.ReactNode; right: React.ReactNode }) {
  return (
    <View className="flex-row gap-3">
      <View className="flex-1">{left}</View>
      <View className="flex-1">{right}</View>
    </View>
  );
}
