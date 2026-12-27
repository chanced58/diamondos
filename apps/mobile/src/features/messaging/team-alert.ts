import { Alert } from 'react-native';
import { TEAM_NOT_NOTIFIED, teamAlertWarning, type TeamAlertResult } from '@baseball/shared';

/** After a change saved with "Notify team": says so when the team wasn't notified. */
export function warnIfTeamNotNotified(result: TeamAlertResult): void {
  if (result.teamAlertProblem) Alert.alert(TEAM_NOT_NOTIFIED, teamAlertWarning(result.teamAlertProblem));
}
