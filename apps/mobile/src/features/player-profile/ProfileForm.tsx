import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, Text, TextInput, View, type TextInputProps } from 'react-native';
import { Button, FormField, SectionHeader } from '@baseball/ui';
import type { PlayerProfileFields } from '@baseball/shared';
import { useKeyboardAppearance, useThemeColors } from '../../theme/ThemeScope';
import { useDiscardGuard } from '../forms/use-discard-guard';
import { toProfileFields, type ProfileFormValues } from './profile-form-model';

const inputClass = 'border border-gray-300 rounded-lg px-3 py-2.5 text-gray-900 bg-white text-base';

interface ProfileFormProps {
  initialValues: ProfileFormValues;
  saving: boolean;
  /** The server's refusal, shown until the player changes something. */
  saveError: string | null;
  /** Once saved, leaving no longer asks to discard. */
  saved: boolean;
  onSubmit: (fields: PlayerProfileFields) => void;
}

/** The recruiting profile's details, the web form's fields. */
export function ProfileForm({ initialValues, saving, saveError, saved, onSubmit }: ProfileFormProps) {
  const [values, setValues] = useState(initialValues);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState<ProfileFormValues | null>(null);
  const keyboardAppearance = useKeyboardAppearance();
  const colors = useThemeColors();

  useDiscardGuard(!saved && JSON.stringify(values) !== JSON.stringify(initialValues));

  const submit = () => {
    const result = toProfileFields(values);
    if ('error' in result) {
      setValidationError(result.error);
      return;
    }
    setValidationError(null);
    setSubmitted(values);
    onSubmit(result.fields);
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
        editable={!saving}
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
        <Button label="Save profile" size="lg" loading={saving} onPress={submit} />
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
