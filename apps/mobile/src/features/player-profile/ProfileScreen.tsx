import { useState, type ReactNode } from 'react';
import { ActivityIndicator, Alert, Image, Linking, Platform, RefreshControl, ScrollView, Share, Text, TouchableOpacity, View } from 'react-native';
import { Stack, router } from 'expo-router';
import { Badge, Button, Card, EmptyState, ErrorState, ListRow, SectionHeader } from '@baseball/ui';
import type { PlayerProfileDetails, PlayerProfileResponse } from '@baseball/shared';
import { describeApiError } from '../../lib/api-client';
import { openOnWeb, webUrl } from '../../lib/web-links';
import { ListGroup } from '../navigation/ListGroup';
import { CareerStatsSection } from './CareerStatsSection';
import { CreateProfile } from './CreateProfile';
import { useProfile, useProfileMutations } from './profile-api';
import { academicFacts, measurableFacts, visibilityState, type ProfileFact } from './profile-display';

const WEB_PROFILE_PATH = '/players/me';

/** The signed-in player's recruiting profile (the web's My Profile). Photos and videos are managed on the web. */
export function ProfileScreen({ userId }: { userId: string }) {
  const query = useProfile(userId);
  const [refreshing, setRefreshing] = useState(false);

  if (query.isPending) {
    return (
      <View className="flex-1 items-center justify-center bg-gray-50">
        <ActivityIndicator />
      </View>
    );
  }
  if (!query.data) {
    return (
      <View className="flex-1 bg-gray-50">
        <ErrorState message={describeApiError(query.error)} onRetry={() => void query.refetch()} />
      </View>
    );
  }

  const { data } = query;
  if (!data.profile) {
    if (data.pro.isPro) return <CreateProfile userId={userId} suggestedHandle={data.suggestedHandle} />;
    return (
      <View className="flex-1 bg-gray-50">
        <EmptyState
          title="No recruiting profile"
          message="A recruiting profile comes with Player Pro, which your team's plan doesn't include."
        />
      </View>
    );
  }

  const refresh = async () => {
    setRefreshing(true);
    await query.refetch();
    setRefreshing(false);
  };
  return (
    <ScrollView
      className="flex-1 bg-gray-50"
      contentContainerStyle={{ padding: 16, paddingBottom: 48 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} />}
    >
      <Stack.Screen options={{ headerRight: EditButton }} />
      <ProfileHeader data={data} profile={data.profile} />
      <VisibilityCard userId={userId} data={data} profile={data.profile} />
      <Details profile={data.profile} />
      <Highlights highlights={data.highlights} />
      <Photos photos={data.photos} />
      <CareerStatsSection userId={userId} />
    </ScrollView>
  );
}

function EditButton() {
  return (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityLabel="Edit profile"
      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
      onPress={() => router.push('/(tabs)/more/profile/edit')}
    >
      <Text className="text-base font-semibold text-white px-2">Edit</Text>
    </TouchableOpacity>
  );
}

function ProfileHeader({ data, profile }: { data: PlayerProfileResponse; profile: PlayerProfileDetails }) {
  const name = `${data.firstName} ${data.lastName}`.trim() || 'Player';
  const initials = `${data.firstName.charAt(0)}${data.lastName.charAt(0)}`.toUpperCase() || '?';
  return (
    <View className="flex-row items-center">
      {profile.profilePhotoUrl ? (
        <Image accessibilityLabel={`${name}'s photo`} source={{ uri: profile.profilePhotoUrl }} className="w-20 h-20 rounded-full bg-gray-200" />
      ) : (
        <View className="w-20 h-20 rounded-full bg-gray-200 items-center justify-center">
          <Text className="text-2xl font-semibold text-gray-600">{initials}</Text>
        </View>
      )}
      <View className="flex-1 ml-4 gap-1">
        <Text accessibilityRole="header" className="text-xl font-bold text-gray-900">{name}</Text>
        {profile.headline ? <Text className="text-sm text-gray-600">{profile.headline}</Text> : null}
        <Badge label={data.pro.label} variant={data.pro.isPro ? 'warning' : 'default'} />
        {data.pro.note && <Text className="text-xs text-gray-500">{data.pro.note}</Text>}
        {data.lastEditedBy && (
          <Text className="text-xs text-gray-500">
            {`Last edited by ${data.lastEditedBy.name}, ${new Date(data.lastEditedBy.at).toLocaleDateString()}`}
          </Text>
        )}
      </View>
    </View>
  );
}

function VisibilityCard({ userId, data, profile }: { userId: string; data: PlayerProfileResponse; profile: PlayerProfileDetails }) {
  const { setPublic } = useProfileMutations(userId);
  const { message, action, canShare } = visibilityState(profile, data.pro.isPro);
  const { publicUrl } = data;

  const change = (isPublic: boolean) =>
    setPublic.mutate(isPublic, { onError: (error) => Alert.alert("Couldn't change who sees your profile", describeApiError(error)) });
  const confirmPublish = () =>
    Alert.alert('Publish your profile?', 'Anyone with the link will be able to see it.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Publish', onPress: () => change(true) },
    ]);
  // iOS shares a link as a link; Android's share sheet only takes text.
  const share = (url: string) => void Share.share(Platform.OS === 'ios' ? { url } : { message: url }).catch(() => undefined);

  return (
    <>
      <SectionHeader title="Visibility" />
      <Card>
        <Text className="text-sm text-gray-700">{message}</Text>
        {canShare && publicUrl && <Text selectable className="text-sm text-gray-500 mt-1">{publicUrl.replace(/^https?:\/\//, '')}</Text>}
        {(action || (canShare && publicUrl)) && (
          <View className="flex-row gap-2 mt-3">
            {canShare && publicUrl && <Button label="Share link" size="sm" onPress={() => share(publicUrl)} />}
            {action === 'publish' && <Button label="Publish" size="sm" loading={setPublic.isPending} onPress={confirmPublish} />}
            {action === 'make_private' && (
              <Button label="Make private" variant="secondary" size="sm" loading={setPublic.isPending} onPress={() => change(false)} />
            )}
          </View>
        )}
      </Card>
    </>
  );
}

function Details({ profile }: { profile: PlayerProfileDetails }) {
  const academics = academicFacts(profile);
  return (
    <>
      <Section title="About" empty={!profile.bio}>
        <Text className="text-base text-gray-900">{profile.bio}</Text>
      </Section>
      <Section title="Measurables" empty={measurableFacts(profile).length === 0}>
        <Facts facts={measurableFacts(profile)} />
      </Section>
      <Section title="Academics" empty={academics.length === 0 && profile.targetMajors.length === 0}>
        <Facts facts={academics} />
        {profile.targetMajors.length > 0 && (
          <Text className="text-sm text-gray-700 mt-1">{`Target majors: ${profile.targetMajors.join(', ')}`}</Text>
        )}
      </Section>
      <Section title="Achievements" empty={profile.achievements.length === 0}>
        {profile.achievements.map((achievement, index) => (
          <Text key={index} className="text-base text-gray-900 py-0.5">{`• ${achievement}`}</Text>
        ))}
      </Section>
    </>
  );
}

function Section({ title, empty, children, action }: { title: string; empty: boolean; children: ReactNode; action?: { label: string; onPress: () => void } }) {
  return (
    <>
      <SectionHeader title={title} action={action} />
      <Card>{empty ? <Text className="text-sm text-gray-500">Not added yet</Text> : children}</Card>
    </>
  );
}

function Facts({ facts }: { facts: ProfileFact[] }) {
  return (
    <View className="flex-row flex-wrap">
      {facts.map(({ label, value }) => (
        <View key={label} accessible accessibilityLabel={`${label} ${value}`} className="w-1/3 py-1.5">
          <Text className="text-xs text-gray-500">{label}</Text>
          <Text className="text-base font-semibold text-gray-900">{value}</Text>
        </View>
      ))}
    </View>
  );
}

const manageOnWeb = () =>
  webUrl(WEB_PROFILE_PATH) === null ? undefined : { label: 'Manage on the web', onPress: () => void openOnWeb(WEB_PROFILE_PATH) };

/** Videos are typed-in links, so only web addresses open. */
function openVideo(url: string) {
  if (!/^https?:\/\//i.test(url)) return;
  Linking.openURL(url).catch(() => Alert.alert("Couldn't open the video"));
}

function Highlights({ highlights }: { highlights: PlayerProfileResponse['highlights'] }) {
  if (highlights.length === 0) return <Section title="Highlights" empty action={manageOnWeb()}>{null}</Section>;
  return (
    <>
      <SectionHeader title="Highlights" action={manageOnWeb()} />
      <ListGroup>
        {highlights.map(({ id, title, url }) => (
          <ListRow key={id} title={title} subtitle="Opens the video" onPress={() => openVideo(url)} />
        ))}
      </ListGroup>
    </>
  );
}

function Photos({ photos }: { photos: PlayerProfileResponse['photos'] }) {
  return (
    <Section title="Photos" empty={photos.length === 0} action={manageOnWeb()}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        {photos.map(({ id, url, caption }) => (
          <Image key={id} accessibilityLabel={caption || 'Gallery photo'} source={{ uri: url }} className="w-32 h-32 rounded-lg bg-gray-200 mr-2" />
        ))}
      </ScrollView>
    </Section>
  );
}
