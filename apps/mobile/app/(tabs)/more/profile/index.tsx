import { useAuth } from '../../../../src/providers/AuthProvider';
import { ProfileScreen } from '../../../../src/features/player-profile/ProfileScreen';

/** More → My Profile: the signed-in player's own recruiting profile. */
export default function MyProfileScreen() {
  const { user } = useAuth();
  return <ProfileScreen userId={user?.id ?? ''} />;
}
