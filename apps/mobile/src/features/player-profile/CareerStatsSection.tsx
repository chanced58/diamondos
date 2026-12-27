import { ActivityIndicator, Text, View } from 'react-native';
import { Button, Card, SectionHeader } from '@baseball/ui';
import type { StatCell } from '@baseball/shared';
import { describeApiError } from '../../lib/api-client';
import { useCareerStats } from './profile-api';

/** Career totals, then a card per season. Loads on its own, since replaying every game is slow. */
export function CareerStatsSection({ userId }: { userId: string }) {
  const query = useCareerStats(userId);
  return (
    <>
      <SectionHeader title="Career stats" />
      {query.isPending ? (
        <Card>
          <ActivityIndicator accessibilityLabel="Loading career stats" />
        </Card>
      ) : !query.data ? (
        <Card>
          <Text accessibilityRole="alert" className="text-sm text-gray-700 mb-3">{describeApiError(query.error)}</Text>
          <Button label="Load stats again" variant="secondary" size="sm" onPress={() => void query.refetch()} />
        </Card>
      ) : !query.data.career && query.data.imported.length === 0 ? (
        <Card>
          <Text className="text-sm text-gray-500">No career stats yet. They appear once your games are scored.</Text>
        </Card>
      ) : (
        <View className="gap-3">
          {query.data.career && <StatCard title="Career" line={query.data.career} />}
          {[...query.data.seasons, ...query.data.imported].map((line) => (
            <StatCard key={line.key} title={line.title} subtitle={line.subtitle} line={line} />
          ))}
        </View>
      )}
    </>
  );
}

function StatCard({
  title,
  subtitle,
  line,
}: {
  title: string;
  subtitle?: string;
  line: { batting: StatCell[] | null; pitching: StatCell[] | null };
}) {
  return (
    <Card>
      <Text className="text-base font-semibold text-gray-900">{title}</Text>
      {subtitle && <Text className="text-sm text-gray-500">{subtitle}</Text>}
      {line.batting && <StatGrid title="Batting" cells={line.batting} />}
      {line.pitching && <StatGrid title="Pitching" cells={line.pitching} />}
      {!line.batting && !line.pitching && <Text className="text-sm text-gray-500 mt-2">No stats recorded yet.</Text>}
    </Card>
  );
}

function StatGrid({ title, cells }: { title: string; cells: StatCell[] }) {
  return (
    <View className="mt-3">
      <Text className="text-xs font-semibold text-gray-500 mb-1">{title}</Text>
      <View className="flex-row flex-wrap">
        {cells.map(({ label, value }) => (
          <View key={label} accessible accessibilityLabel={`${label} ${value}`} className="w-1/4 py-1.5">
            <Text className="text-xs text-gray-500">{label}</Text>
            <Text className="text-base font-semibold text-gray-900">{value}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}
