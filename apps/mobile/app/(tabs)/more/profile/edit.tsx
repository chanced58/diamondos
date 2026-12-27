import { useEffect, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { router } from 'expo-router';
import { EmptyState, ErrorState } from '@baseball/ui';
import type { PlayerProfileDetails } from '@baseball/shared';
import { useAuth } from '../../../../src/providers/AuthProvider';
import { describeApiError } from '../../../../src/lib/api-client';
import { ProfileForm } from '../../../../src/features/player-profile/ProfileForm';
import { formFromProfile } from '../../../../src/features/player-profile/profile-form-model';
import { useProfile, useProfileMutations } from '../../../../src/features/player-profile/profile-api';

/** Edit the details of the signed-in player's recruiting profile. */
export default function EditProfileScreen() {
  const { user } = useAuth();
  const userId = user?.id ?? '';
  const query = useProfile(userId);

  if (query.data?.profile) return <EditProfile userId={userId} profile={query.data.profile} />;
  return (
    <View className="flex-1 justify-center bg-gray-50">
      {query.isPending ? (
        <ActivityIndicator />
      ) : query.data ? (
        <EmptyState title="No recruiting profile" message="Create your profile before editing it." />
      ) : (
        <ErrorState message={describeApiError(query.error)} onRetry={() => void query.refetch()} />
      )}
    </View>
  );
}

function EditProfile({ userId, profile }: { userId: string; profile: PlayerProfileDetails }) {
  // The version the form was filled from. A refetch while typing must not replace it: the save
  // would then pass the changed-since check and overwrite what a parent just saved on the web.
  const [opened] = useState(profile);
  const { update } = useProfileMutations(userId);

  // Go back after the render that drops the form's discard guard.
  const saved = update.isSuccess;
  useEffect(() => {
    if (saved) router.back();
  }, [saved]);

  return (
    <ProfileForm
      initialValues={formFromProfile(opened)}
      saving={update.isPending}
      saveError={update.isError ? describeApiError(update.error) : null}
      saved={saved}
      onSubmit={(fields) => update.mutate({ ...fields, expectedUpdatedAt: opened.updatedAt })}
    />
  );
}
