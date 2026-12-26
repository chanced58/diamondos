import { View, Text, TouchableOpacity } from 'react-native';
import { toggleHardHit, type HardHitAnswer } from '@baseball/shared';

/** The scorer's answer to "Hard hit ball?", held by whoever records the play. */
export interface HardHitControl {
  value: HardHitAnswer;
  onChange: (next: HardHitAnswer) => void;
}

const ANSWERS = [
  { answer: true, label: 'Yes', testID: 'hard-hit-yes' },
  { answer: false, label: 'No', testID: 'hard-hit-no' },
];

/** An optional Yes / No. Tapping the selected button clears the answer. */
export function HardHitRow({ value, onChange }: HardHitControl) {
  return (
    <View className="flex-row items-center gap-2">
      <Text className="text-score-sm font-semibold text-gray-700 mr-1">Hard hit ball?</Text>
      {ANSWERS.map(({ answer, label, testID }) => {
        const selected = value === answer;
        return (
          <TouchableOpacity
            key={testID}
            testID={testID}
            accessibilityRole="button"
            accessibilityLabel={`Hard hit ball: ${label}`}
            accessibilityState={{ selected }}
            onPress={() => onChange(toggleHardHit(value, answer))}
            className={`px-3 py-2 rounded-full border ${selected ? 'bg-slate-800 border-slate-800' : 'bg-white border-slate-300'}`}
          >
            <Text className={`text-score-sm font-semibold ${selected ? 'text-white' : 'text-slate-700'}`}>{label}</Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}
