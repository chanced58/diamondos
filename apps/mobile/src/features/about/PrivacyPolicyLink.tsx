import { Alert, Linking, Text, TouchableOpacity } from 'react-native';

async function openPolicy(url: string, label: string) {
  try {
    await Linking.openURL(url);
  } catch (error) {
    console.warn('Could not open ' + label, url, error);
    Alert.alert('Couldn’t open ' + label, `Visit ${url} in your browser.`);
  }
}

export function PrivacyPolicyLink({ onDark = false }: { onDark?: boolean }) {
  return <PolicyLink label="Privacy Policy" url="https://www.inninglink.com/privacy" onDark={onDark} />;
}

export function TermsLink({ onDark = false }: { onDark?: boolean }) {
  return <PolicyLink label="Terms of Use" url="https://www.inninglink.com/terms" onDark={onDark} />;
}

function PolicyLink({ label, url, onDark }: { label: string; url: string; onDark: boolean }) {
  return (
    <TouchableOpacity
      accessibilityRole="link"
      accessibilityHint={`Opens the InningLink ${label} in your browser`}
      className="min-h-[44px] items-center justify-center self-center px-4"
      onPress={() => void openPolicy(url, label)}
    >
      <Text className={onDark ? 'text-white underline' : 'text-blue-800 underline'}>
        {label}
      </Text>
    </TouchableOpacity>
  );
}
