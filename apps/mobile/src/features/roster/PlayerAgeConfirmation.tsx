import { Switch, Text, View } from 'react-native';

export function PlayerAgeConfirmation({ checked, onChange }: { checked: boolean; onChange: (value: boolean) => void }) {
  return (
    <View className="mb-3 flex-row items-center gap-3">
      <Switch accessibilityLabel="Player is at least 13" value={checked} onValueChange={onChange} />
      <Text className="flex-1 text-sm text-gray-700">
        I confirm this player is at least 13. For younger players, leave the player email blank and invite a parent or guardian.
      </Text>
    </View>
  );
}
