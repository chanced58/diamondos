import { Alert, Text, TouchableOpacity } from 'react-native';

interface HeldPlaysNoticeProps {
  /** describeClockHold / describeImportHold result for this game (null when none). */
  hold: { label: string; explanation: string } | null;
}

/** A tappable "N plays waiting" line; tapping explains why and what to do. */
export function HeldPlaysNotice({ hold }: HeldPlaysNoticeProps) {
  if (!hold) return null;
  return (
    <TouchableOpacity
      accessibilityRole="button"
      onPress={() => Alert.alert('Plays waiting to upload', hold.explanation)}
    >
      <Text className="text-score-xs text-red-600">{hold.label}</Text>
    </TouchableOpacity>
  );
}
