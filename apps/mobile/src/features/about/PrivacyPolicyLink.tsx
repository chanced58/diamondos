import { Alert, Linking, Text, TouchableOpacity } from 'react-native';

const POLICY_URL = 'https://www.inninglink.com/privacy';

async function openPolicy() {
  try {
    await Linking.openURL(POLICY_URL);
  } catch (error) {
    console.warn('Could not open the privacy policy', POLICY_URL, error);
    Alert.alert('Couldn’t open the privacy policy', `Visit ${POLICY_URL} in your browser.`);
  }
}

export function PrivacyPolicyLink({ onDark = false }: { onDark?: boolean }) {
  return (
    <TouchableOpacity
      accessibilityRole="link"
      accessibilityHint="Opens the InningLink privacy policy in your browser"
      className="min-h-[44px] items-center justify-center self-center px-4"
      onPress={() => void openPolicy()}
    >
      <Text className={onDark ? 'text-white underline' : 'text-blue-800 underline'}>
        Privacy Policy
      </Text>
    </TouchableOpacity>
  );
}
