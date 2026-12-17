/** @jest-environment jsdom */
import { render, screen } from '@testing-library/react';
import { StandingsTable } from '../StandingsTable';

const row = (over: Record<string, unknown>) => ({
  team_id: null, opponent_team_id: null, team_name: 'Team', wins: 1, losses: 0, ties: 0, win_pct: 1,
  runs_for: 0, runs_against: 0, streak: '', division_id: null, ...over,
});

describe('StandingsTable', () => {
  it('should render an opponent-team row without a team link', () => {
    render(
      <StandingsTable
        rows={[row({ team_id: 't1', team_name: 'Reds' }), row({ opponent_team_id: 'ot1', team_name: 'Old Team' })] as never}
        slug="metro"
        season="Summer 2009"
        leagueOwnedIds={new Set()}
      />,
    );
    expect(screen.getByRole('link', { name: 'Reds' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Old Team' })).toBeNull();
    expect(screen.getByText('Old Team')).toBeTruthy();
  });

  it('should link a league-owned team row to its team page', () => {
    render(
      <StandingsTable
        rows={[row({ opponent_team_id: 'ot1', team_name: 'Wolves' }), row({ opponent_team_id: 'ot2', team_name: 'Old Timers' })] as never}
        slug="metro"
        season="2027"
        leagueOwnedIds={new Set(['ot1'])}
      />,
    );
    expect(screen.getByRole('link', { name: 'Wolves' }).getAttribute('href')).toBe('/l/metro/team/ot1?season=2027');
    expect(screen.queryByRole('link', { name: 'Old Timers' })).toBeNull();
  });
});
