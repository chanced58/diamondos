import { useState } from 'react';
import { Platform, Text, TouchableOpacity, View } from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import { localDateFromParts, partsFromLocalDate } from './date-parts';
import { useScopeTheme } from '../../theme/ThemeScope';

interface DateTimeFieldsProps {
  date: string;
  time: string;
  onChange: (parts: { date: string; time: string }) => void;
  testID?: string;
  /** False shows the time alone (an end time on the start's day). */
  showDate?: boolean;
  /** False shows the date alone (a tournament's first and last day). */
  showTime?: boolean;
}

/**
 * A date and a time, as the coach means them at the field. iOS shows the
 * compact inline pickers; Android opens its dialog from a button.
 */
export function DateTimeFields({ date, time, onChange, testID, showDate = true, showTime = true }: DateTimeFieldsProps) {
  const [androidPicker, setAndroidPicker] = useState<'date' | 'time' | null>(null);
  // iOS draws the compact picker from the interface style; pin it to the scope
  // so a Light scope (e.g. under a dark app) stays light.
  const themeVariant = useScopeTheme() === 'light' ? 'light' : 'dark';
  const value = localDateFromParts(date, time);
  const modes = !showDate ? (['time'] as const) : showTime ? (['date', 'time'] as const) : (['date'] as const);

  // onValueChange fires only for a picked value; Android's dialog reports a
  // cancel through onDismiss (datetimepicker 9 deprecated the combined onChange).
  const pick = (mode: 'date' | 'time') => (_event: unknown, picked: Date) => {
    setAndroidPicker(null);
    const next = partsFromLocalDate(picked);
    onChange(mode === 'date' ? { date: next.date, time } : { date, time: next.time });
  };
  const closeAndroidPicker = () => setAndroidPicker(null);

  if (Platform.OS === 'ios') {
    return (
      <View testID={testID} className="flex-row items-center gap-2">
        {modes.map((mode) => (
          <DateTimePicker key={mode} value={value} mode={mode} display="compact" themeVariant={themeVariant} onValueChange={pick(mode)} />
        ))}
      </View>
    );
  }

  return (
    <View testID={testID} className="flex-row gap-2">
      {modes.map((mode) => (
        <TouchableOpacity
          key={mode}
          accessibilityRole="button"
          onPress={() => setAndroidPicker(mode)}
          className="flex-1 border border-gray-300 rounded-lg px-3 py-2.5 bg-white"
        >
          <Text className="text-base text-gray-900">{mode === 'date' ? date : time}</Text>
        </TouchableOpacity>
      ))}
      {androidPicker && (
        <DateTimePicker value={value} mode={androidPicker} onValueChange={pick(androidPicker)} onDismiss={closeAndroidPicker} />
      )}
    </View>
  );
}
