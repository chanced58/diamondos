import { gameIdResultSchema } from '../game-form';
import { teamAlertProblemSchema, teamAlertTitle, teamAlertWarning } from '../team-alert';

describe('a saved change with a team alert', () => {
  it('should say why the team was not notified', () => {
    expect(gameIdResultSchema.parse({ gameId: 'g1', teamAlertProblem: 'no_team_channel' })).toEqual({ gameId: 'g1', teamAlertProblem: 'no_team_channel' });
  });

  it('should have words for each reason', () => {
    expect(teamAlertProblemSchema.options).toContain('no_recipients');
    for (const problem of teamAlertProblemSchema.options) expect(teamAlertWarning(problem)).toMatch(/^Your change is saved/);
  });

  it('should not say the team missed it when that is only possible', () => {
    expect(teamAlertTitle('no_recipients')).toBe('Your team was not notified');
    expect(teamAlertTitle('unconfirmed')).toBe('Your team may not have been notified');
  });

  it('should still read as saved from an older web, or with a reason this app does not know', () => {
    expect(gameIdResultSchema.parse({ gameId: 'g1' })).toEqual({ gameId: 'g1' });
    expect(gameIdResultSchema.parse({ gameId: 'g1', teamAlertProblem: 'quota' }).gameId).toBe('g1');
  });
});
