/** @jest-environment jsdom */
import { render, screen, within } from '@testing-library/react';
import type { CardTable } from '@/lib/league-home/player-page';
import { PlayerCardTable } from '../[playerId]/_components/PlayerCardTable';
import { PlayerBlocked } from '../[playerId]/_components/PlayerBlocked';

const table: CardTable = {
  columns: [
    { key: 'g', label: 'G' },
    { key: 'h', label: 'H' },
  ],
  rows: [
    {
      kind: 'season',
      season: 'Spring 2024',
      league: { name: 'Metro', href: '/l/metro' },
      team: { name: 'Hawks', href: '/l/metro/team/t1?season=Spring%202024' },
      cells: { g: '3', h: '4' },
    },
    { kind: 'career', season: null, league: null, team: null, cells: { g: '3', h: '4' } },
  ],
};

describe('PlayerCardTable', () => {
  it('should show season rows with team links and a Career row', () => {
    render(<PlayerCardTable caption="Batting" table={table} showLeagueColumn={false} />);
    expect(screen.getByRole('link', { name: 'Hawks' }).getAttribute('href')).toBe('/l/metro/team/t1?season=Spring%202024');
    const career = screen.getByText('Career').closest('tr') as HTMLElement;
    expect(within(career).getAllByRole('cell').map((c) => c.textContent)).toEqual(['Career', '', '3', '4']);
    expect(screen.queryByRole('columnheader', { name: 'League' })).toBeNull();
  });

  it('should show the league column when asked', () => {
    render(<PlayerCardTable caption="Batting" table={table} showLeagueColumn />);
    expect(screen.getByRole('columnheader', { name: 'League' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Metro' }).getAttribute('href')).toBe('/l/metro');
  });

  it('should show a footnote when given', () => {
    render(<PlayerCardTable caption="Pitching" table={table} showLeagueColumn={false} footnote="Career ERA is per 7 innings." />);
    expect(screen.getByText('Career ERA is per 7 innings.')).toBeTruthy();
  });
});

describe('PlayerBlocked', () => {
  it('should tell a non-member the pages are for league members', () => {
    render(<PlayerBlocked reason="members_only" leagueName="Metro" slug="metro" redirectTo="/l/metro/player/p1" />);
    expect(screen.getByText('Player pages in this league are visible to its members.')).toBeTruthy();
    expect(screen.getByRole('link', { name: '← Metro' }).getAttribute('href')).toBe('/l/metro');
  });

  it('should ask a signed-out viewer to sign in', () => {
    render(<PlayerBlocked reason="sign_in" leagueName="Metro" slug="metro" redirectTo="/l/metro/player/p1" />);
    expect(screen.getByRole('link', { name: 'Sign in' }).getAttribute('href')).toBe('/login?redirectTo=%2Fl%2Fmetro%2Fplayer%2Fp1');
  });
});
