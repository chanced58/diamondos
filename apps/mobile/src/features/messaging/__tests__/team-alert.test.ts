import { Alert } from 'react-native';
import { warnIfTeamNotNotified } from '../team-alert';

it('should warn in words that fit what is known, and only when there is a problem', () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  warnIfTeamNotNotified({});
  expect(alert).not.toHaveBeenCalled();
  warnIfTeamNotNotified({ teamAlertProblem: 'unconfirmed' });
  expect(alert).toHaveBeenLastCalledWith('Your team may not have been notified', expect.stringMatching(/^Your change is saved/));
});
