import { useEffect } from 'react';
import { ActivityIndicator, ScrollView, View } from 'react-native';
import { router } from 'expo-router';
import { EmptyState, ErrorState, ListRow, SectionHeader } from '@baseball/ui';
import type { DevelopmentPlayer, PersonalGoalsPlayer } from '@baseball/shared';
import { ListGroup } from '../../../../src/features/navigation/ListGroup';
import { useDevelopmentPlayers } from '../../../../src/features/player-development/development-api';
import { describeApiError } from '../../../../src/lib/api-client';

type Entry = { kind: 'team'; player: DevelopmentPlayer } | { kind: 'personal'; player: PersonalGoalsPlayer };

function openEntry(method: 'push' | 'replace', entry: Entry) {
  if (entry.kind === 'team') {
    router[method]({
      pathname: '/(tabs)/more/goals/[teamId]/[playerId]',
      params: { teamId: entry.player.teamId, playerId: entry.player.playerId },
    });
    return;
  }
  router[method]({
    pathname: '/(tabs)/more/goals/personal/[userId]',
    params: { userId: entry.player.userId, firstName: entry.player.firstName },
  });
}

const relationLabel = (relation: DevelopmentPlayer['relation']) => (relation === 'self' ? 'You' : 'Your child');

/**
 * The players a player or parent login can open goals for, by team, then the logins reached only for their
 * personal goals (no shared team's plan has goals and notes, another of the login's teams does). A single
 * entry opens straight away.
 */
export default function GoalsIndexScreen() {
  const query = useDevelopmentPlayers();
  const players = query.data?.players ?? [];
  const personalOnly = query.data?.personalGoalsOnly ?? [];
  const entries: Entry[] = [
    ...players.map((player) => ({ kind: 'team' as const, player })),
    ...personalOnly.map((player) => ({ kind: 'personal' as const, player })),
  ];
  const onlyEntry = entries.length === 1 ? entries[0] : null;

  useEffect(() => {
    if (onlyEntry) openEntry('replace', onlyEntry);
  }, [onlyEntry]);

  if (query.isPending || onlyEntry) {
    return (
      <View className="flex-1 items-center justify-center bg-gray-50">
        <ActivityIndicator />
      </View>
    );
  }
  if (query.error) return <ErrorState message={describeApiError(query.error)} onRetry={() => void query.refetch()} />;
  if (entries.length === 0) return <EmptyState title="No goals yet" message="Goals appear for the players you are on the roster as, or a parent of." />;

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
                  subtitle={relationLabel(p.relation)}
                  onPress={() => openEntry('push', { kind: 'team', player: p })}
                />
              ))}
          </ListGroup>
        </View>
      ))}
      {personalOnly.length > 0 && (
        <View>
          <SectionHeader title="Personal goals" />
          <ListGroup>
            {personalOnly.map((p) => (
              <ListRow
                key={p.userId}
                title={`${p.firstName} ${p.lastName}`}
                subtitle={`${relationLabel(p.relation)} · personal goals`}
                onPress={() => openEntry('push', { kind: 'personal', player: p })}
              />
            ))}
          </ListGroup>
        </View>
      )}
    </ScrollView>
  );
}
