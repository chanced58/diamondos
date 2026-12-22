/** @jest-environment jsdom */
import { render, screen } from '@testing-library/react';
import { TeamsSection } from '../TeamsSection';
import type { LeagueTeam } from '@/lib/league-home/league-teams';

const team = (id: string, name: string, over: Partial<LeagueTeam> = {}): LeagueTeam => ({
  id, kind: 'team', name, logoUrl: null, divisionId: null, isActiveMember: true, ...over,
});

describe('TeamsSection', () => {
  it('should say there are no teams yet when empty', () => {
    render(<TeamsSection slug="metro" season="2027" teams={[]} divisions={[]} />);
    expect(screen.getByRole('heading', { name: 'Teams' })).toBeTruthy();
    expect(screen.getByText('No teams yet.')).toBeTruthy();
  });

  it('should group teams by division in the given order with ungrouped teams under Other', () => {
    render(
      <TeamsSection
        slug="metro"
        season="2027"
        teams={[team('a', 'Hawks', { divisionId: 'd2' }), team('b', 'Owls', { divisionId: 'd1' }), team('c', 'Loners')]}
        divisions={[{ id: 'd1', name: 'East' }, { id: 'd2', name: 'West' }]}
      />,
    );
    const headings = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
    expect(headings).toEqual(['East', 'West', 'Other']);
    expect(screen.getByRole('link', { name: 'Owls' }).getAttribute('href')).toBe('/l/metro/team/b?season=2027');
  });

  it('should show no group heading when the league has no divisions, and put a logo on a chip', () => {
    const { container } = render(
      <TeamsSection slug="metro" season="2027" teams={[team('a', 'Hawks', { logoUrl: 'https://x/y.png' })]} divisions={[]} />,
    );
    expect(screen.queryAllByRole('heading', { level: 3 })).toHaveLength(0);
    expect(container.querySelector('img.logo-chip')).toBeTruthy();
    expect(container.querySelector('[data-team-initials]')).toBeNull();
  });

  it('should show the initials of a team with no logo, leaving the link named after the team', () => {
    const { container } = render(
      <TeamsSection slug="metro" season="2027" teams={[team('a', 'North Hawks')]} divisions={[]} />,
    );
    expect(container.querySelector('[data-team-initials]')?.textContent).toBe('NH');
    expect(screen.getByRole('link', { name: 'North Hawks' })).toBeTruthy();
  });
});
