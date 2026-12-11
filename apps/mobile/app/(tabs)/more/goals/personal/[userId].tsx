import { useLocalSearchParams } from 'expo-router';
import { PersonalGoalsScreen } from '../../../../../src/features/player-development/GoalsScreen';

/** A login's personal goals on their own, for a player or child no shared team's plan reaches (More → Goals). */
export default function PersonalGoalsDetailScreen() {
  const { userId = '', firstName } = useLocalSearchParams<{ userId: string; firstName?: string }>();
  return <PersonalGoalsScreen userId={userId} firstName={firstName} />;
}
