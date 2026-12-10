import { useLocalSearchParams } from 'expo-router';
import { GoalsScreen } from '../../../../../src/features/player-development/GoalsScreen';

/** Goals and notes for a player or child, on the team named in the route (not the active team). */
export default function GoalsDetailScreen() {
  const { teamId = '', playerId = '' } = useLocalSearchParams<{ teamId: string; playerId: string }>();
  return <GoalsScreen teamId={teamId || null} playerId={playerId} />;
}
