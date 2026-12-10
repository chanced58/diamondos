import { useLocalSearchParams } from 'expo-router';
import { useRole } from '../../../../../src/providers/RoleProvider';
import { GoalsScreen } from '../../../../../src/features/player-development/GoalsScreen';

/** A roster player's goals and notes on the active team. */
export default function RosterPlayerGoalsScreen() {
  const { playerId = '' } = useLocalSearchParams<{ playerId: string }>();
  const { activeTeam } = useRole();
  return <GoalsScreen teamId={activeTeam?.teamId ?? null} playerId={playerId} />;
}
