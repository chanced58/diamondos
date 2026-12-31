import { ScrollView } from 'react-native';
import { router } from 'expo-router';
import { ListRow, SectionHeader } from '@baseball/ui';
import { Feature, TRAINING_ROLES } from '@baseball/shared';
import { useAuth } from '../../../src/providers/AuthProvider';
import { useCan, useRole } from '../../../src/providers/RoleProvider';
import { isPlayerSomewhere, showsStaffRows, showsTournaments } from '../../../src/features/navigation/more-rows';
import { ListGroup } from '../../../src/features/navigation/ListGroup';
import { openOnWeb, webUrl } from '../../../src/lib/web-links';
import { useDevelopmentPlayers } from '../../../src/features/player-development/development-api';
import { appearanceLabel } from '../../../src/theme/appearance-options';
import { useThemePreference } from '../../../src/theme/ThemeProvider';

const LEAGUE_ROLE_LABELS = { league_admin: 'League admin', league_manager: 'League manager' } as const;

/**
 * Everything that isn't one of the four primary tabs. Rows for features
 * still being brought to the app open the web dashboard instead.
 */
export default function MoreScreen() {
  const { user, signOut } = useAuth();
  const { leagueRoles, organizationRoles, memberships, activeTeam } = useRole();
  const isCoach = useCan('team.coach');
  // As on the web, training is for anyone with a coaching role on any team.
  const offersTraining = memberships.some((m) => TRAINING_ROLES.includes(m.role));
  const offersStaffRows = showsStaffRows(activeTeam);
  const hasTournaments = offersStaffRows && showsTournaments(memberships);
  // As on the web, the league page is on plans with league management.
  const hasLeague = useCan(Feature.LEAGUE_MANAGEMENT) && offersStaffRows;
  // Facility bookings are on plans with facilities.
  const hasFacilities = useCan(Feature.FACILITIES) && offersStaffRows;
  // As the web sidebar, Practices is on plans with practice planning; scouting
  // cards come with opponent tracking.
  const hasPractices = useCan(Feature.PRACTICE_PLANNING);
  const hasScoutingCards = useCan(Feature.OPPONENT_TRACKING);
  const hasWeb = webUrl('/') !== null;
  const { themePreference } = useThemePreference();
  // Hidden while loading or on error: a coach with no player of their own has no goals to open.
  const developmentEntries = useDevelopmentPlayers().data;
  const offersGoals = (developmentEntries?.players.length ?? 0) + (developmentEntries?.personalGoalsOnly.length ?? 0) > 0;

  return (
    <ScrollView className="flex-1 bg-gray-50" contentContainerStyle={{ padding: 16, paddingTop: 0 }}>
      {isPlayerSomewhere(memberships) && (
        <>
          <SectionHeader title="Player" />
          <ListGroup>
            <ListRow
              title="My Profile"
              subtitle="Recruiting page, measurables and career stats"
              onPress={() => router.push('/(tabs)/more/profile')}
            />
          </ListGroup>
        </>
      )}

      <SectionHeader title="Team" />
      <ListGroup>
        <ListRow
          title="Roster"
          subtitle="Players and positions"
          onPress={() => router.push('/(tabs)/more/roster')}
        />
        {hasPractices && (
          <ListRow
            title="Practices"
            subtitle="Upcoming practices and attendance"
            onPress={() => router.push('/(tabs)/more/practices')}
          />
        )}
        {hasLeague && (
          <ListRow
            title="League"
            subtitle="Standings, divisions and staff"
            onPress={() => router.push('/(tabs)/more/league')}
          />
        )}
        {hasTournaments && (
          <ListRow
            title="Tournaments"
            subtitle="Tournament teams, games and stats"
            onPress={() => router.push('/(tabs)/more/tournaments')}
          />
        )}
        {hasFacilities && (
          <ListRow
            title="Facilities"
            subtitle="Cage, field and bullpen bookings"
            onPress={() => router.push('/(tabs)/more/facilities')}
          />
        )}
        {isCoach && (
          <ListRow
            title="Opponents"
            subtitle={hasScoutingCards ? 'Opponent rosters and scouting cards' : 'Opponent rosters'}
            onPress={() => router.push('/(tabs)/more/opponents')}
          />
        )}
        {isCoach && (
          <ListRow
            title="Team members"
            subtitle="Staff, parents, player accounts and invites"
            onPress={() => router.push('/(tabs)/more/members')}
          />
        )}
        {isCoach && (
          <ListRow
            title="Seasons"
            subtitle="Create seasons and set the active one"
            onPress={() => router.push('/(tabs)/more/seasons')}
          />
        )}
        {offersGoals && (
          <ListRow
            title="Goals"
            subtitle="Season goals, personal goals and notes"
            onPress={() => router.push('/(tabs)/more/goals')}
          />
        )}
        {offersTraining && (
          <ListRow
            title="Training"
            subtitle="Learn InningLink and get Certified"
            onPress={() => router.push('/(tabs)/more/training')}
          />
        )}
      </ListGroup>

      {leagueRoles.length > 0 && (
        <>
          <SectionHeader title="League admin" />
          <ListGroup>
            {leagueRoles.map((role) => (
              <ListRow
                key={role.leagueId}
                title={role.leagueName}
                subtitle={LEAGUE_ROLE_LABELS[role.role]}
                onPress={() => router.push({ pathname: '/(tabs)/more/league-admin/[leagueId]', params: { leagueId: role.leagueId } })}
              />
            ))}
          </ListGroup>
        </>
      )}

      {hasWeb && organizationRoles.length > 0 && (
        <>
          <SectionHeader title="Organization admin" />
          <ListGroup>
            {organizationRoles.map((org) => (
              <ListRow
                key={org.organizationId}
                title={`${org.organizationName} · opens on the web`}
                onPress={() => void openOnWeb(`/organization/${encodeURIComponent(org.organizationSlug)}`)}
              />
            ))}
          </ListGroup>
        </>
      )}

      {hasWeb && (
        <>
          <SectionHeader title="On the web" />
          <ListGroup>
            <ListRow
              title="Open InningLink on the web"
              subtitle="Player profiles, branding, league setup and more"
              onPress={() => void openOnWeb('/dashboard')}
            />
          </ListGroup>
        </>
      )}

      <SectionHeader title="App" />
      <ListGroup>
        <ListRow
          title="Appearance"
          subtitle={appearanceLabel(themePreference)}
          onPress={() => router.push('/(tabs)/more/appearance')}
        />
        <ListRow
          title="About"
          subtitle="App version, sync status and support"
          onPress={() => router.push('/(tabs)/more/about')}
        />
      </ListGroup>

      <SectionHeader title="Account" />
      <ListGroup>
        <ListRow title="Signed in as" subtitle={user?.email ?? undefined} />
        <ListRow
          title="Password"
          subtitle="Set or change your sign-in password"
          onPress={() => router.push('/(tabs)/more/password')}
        />
        <ListRow title="Sign out" onPress={() => void signOut()} showChevron={false} />
      </ListGroup>
    </ScrollView>
  );
}
