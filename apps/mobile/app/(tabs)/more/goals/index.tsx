import { useEffect } from 'react';
import { ActivityIndicator, ScrollView, View } from 'react-native';
import { router } from 'expo-router';
import { EmptyState, ErrorState, ListRow, SectionHeader } from '@baseball/ui';
import type { DevelopmentPlayer } from '@baseball/shared';
import { ListGroup } from '../../../../src/features/navigation/ListGroup';
import { useDevelopmentPlayers } from '../../../../src/features/player-development/development-api';
import { describeApiError } from '../../../../src/lib/api-client';

const openGoals = (method: 'push' | 'replace', player: DevelopmentPlayer) =>
  router[method]({ pathname: '/(tabs)/more/goals/[teamId]/[playerId]', params: { teamId: player.teamId, playerId: player.playerId } });

/** The players a player or parent login can open goals for, by team; a single one opens straight away. */
export default function GoalsIndexScreen() {
  const query = useDevelopmentPlayers();
  const players = query.data ?? [];
  const onlyPlayer = players.length === 1 ? players[0] : null;

  useEffect(() => {
    if (onlyPlayer) openGoals('replace', onlyPlayer);
  }, [onlyPlayer]);

  if (query.isPending || onlyPlayer) {
    return (
      <View className="flex-1 items-center justify-center bg-gray-50">
        <ActivityIndicator />
      </View>
    );
  }
  if (query.error) return <ErrorState message={describeApiError(query.error)} onRetry={() => void query.refetch()} />;
  if (players.length === 0) return <EmptyState title="No goals yet" message="Goals appear for the players you are on the roster as, or a parent of." />;

  const teams = [...new Map(players.map((p) => [p.teamId, p.teamName])).entries()];
  return (
    <ScrollView className="flex-1 bg-gray-50" contentContainerStyle={{ padding: 16, paddingTop: 0 }}>
      {teams.map(([teamId, teamName]) => (
        <View key={teamId}>
          <SectionHeader title={teamName} />
          <ListGroup>
            {players
              .filter((p) => p.teamId === teamId)
              .map((p) => (
                <ListRow
                  key={`${p.teamId}:${p.playerId}`}
                  title={`${p.firstName} ${p.lastName}`}
                  subtitle={p.relation === 'self' ? 'You' : 'Your child'}
                  onPress={() => openGoals('push', p)}
                />
              ))}
          </ListGroup>
        </View>
      ))}
    </ScrollView>
  );
}
