/** @jest-environment jsdom */
import { render, screen } from '@testing-library/react';
import { RecentUpcoming } from '../RecentUpcoming';

const upcoming = (over: Record<string, unknown> = {}) => [
  { id: 'g1', label: 'Reds vs Aces — May 1', opponent: 'Aces', when: 'May 1', ...over },
];

function renderUpcoming(items: ReturnType<typeof upcoming>) {
  render(<RecentUpcoming recent={[]} upcoming={items} slug="metro" season="2027" />);
}

describe('RecentUpcoming upcoming games', () => {
  it('should link a league-owned opponent to its team page', () => {
    renderUpcoming(upcoming({ team: 'Reds', opponent_team_id: 'ot1' }));
    expect(screen.getByRole('link', { name: 'Aces' }).getAttribute('href')).toBe('/l/metro/team/ot1?season=2027');
  });

  it('should show an external opponent as plain text', () => {
    renderUpcoming(upcoming({ team: 'Reds' }));
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByText('Reds vs Aces — May 1')).toBeTruthy();
  });
});
