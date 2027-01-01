import { useEffect, useState } from 'react';
import { Alert, Linking, Platform, ScrollView, Share, Text, View } from 'react-native';
import { Button, SectionHeader } from '@baseball/ui';
import { PrivacyPolicyLink, TermsLink } from '../../../src/features/about/PrivacyPolicyLink';
import { aboutSections, aboutText, SUPPORT_EMAIL, supportEmailUrl } from '../../../src/features/about/about-details';
import { ListGroup } from '../../../src/features/navigation/ListGroup';
import { UPDATE_ID, versionLabel } from '../../../src/lib/app-version';
import { getDeviceId } from '../../../src/lib/device-id';
import { useAuth } from '../../../src/providers/AuthProvider';
import { useRole } from '../../../src/providers/RoleProvider';
import { useSyncContext } from '../../../src/providers/SyncProvider';

function phoneLabel(): string {
  if (Platform.OS === 'android') {
    const { Brand, Model, Release } = Platform.constants;
    return `Android ${Release} · ${Brand} ${Model}`;
  }
  const device = Platform.OS === 'ios' && Platform.isPad ? 'iPad' : 'iPhone';
  return `iOS ${Platform.Version} · ${device}`;
}

async function emailSupport(details: string) {
  try {
    await Linking.openURL(supportEmailUrl(details));
  } catch (err) {
    console.warn('about: could not open a support email', err);
    Alert.alert("Couldn't open an email", `Write to ${SUPPORT_EMAIL}, and use Share details to copy what's on this screen.`);
  }
}

async function shareDetails(details: string) {
  try {
    await Share.share({ message: details });
  } catch (err) {
    console.warn('about: could not open the share sheet', err);
    Alert.alert("Couldn't share", 'Take a screenshot of this screen instead.');
  }
}

/** What this phone is running and whether it has synced, for a user to send support. Works offline. */
export default function AboutScreen() {
  const { user } = useAuth();
  const { activeTeam } = useRole();
  const { lastSyncedAt, lastSyncError, isOffline, pendingEventsCount } = useSyncContext();
  const [deviceId, setDeviceId] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    getDeviceId()
      .then((id) => {
        if (mounted) setDeviceId(id);
      })
      .catch((err: unknown) => console.warn('about: could not read the device ID', err));
    return () => {
      mounted = false;
    };
  }, []);

  const sections = aboutSections(
    {
      version: versionLabel(),
      updateId: UPDATE_ID,
      phone: phoneLabel(),
      deviceId,
      email: user?.email ?? null,
      teamName: activeTeam?.teamName ?? null,
      teamRole: activeTeam?.role ?? null,
      lastSyncedAt,
      isOffline,
      waitingPlays: pendingEventsCount,
      syncProblem: lastSyncError?.message ?? null,
    },
    Date.now(),
  );
  const details = aboutText(sections);

  return (
    <ScrollView className="flex-1 bg-gray-50" contentContainerStyle={{ padding: 16 }}>
      <Text className="text-sm text-gray-500">Having trouble? Send us these details so we can find the problem faster.</Text>
      <View className="mt-3 gap-2">
        <Button label="Email support" onPress={() => void emailSupport(details)} />
        <Button label="Share details" variant="secondary" onPress={() => void shareDetails(details)} />
        <PrivacyPolicyLink />
        <TermsLink />
      </View>
      {sections.map((section) => (
        <View key={section.title}>
          <SectionHeader title={section.title} />
          <ListGroup>
            {section.rows.map((row) => (
              <View key={row.label} className="bg-white px-4 py-3">
                <Text className="text-sm text-gray-500">{row.label}</Text>
                <Text selectable className="text-base text-gray-900 mt-0.5">
                  {row.value}
                </Text>
              </View>
            ))}
          </ListGroup>
        </View>
      ))}
    </ScrollView>
  );
}
