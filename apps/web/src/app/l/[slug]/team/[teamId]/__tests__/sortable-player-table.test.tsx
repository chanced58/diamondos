/** @jest-environment jsdom */
import { render, screen } from '@testing-library/react';
import type { TeamPlayerStatRow } from '@/lib/league-home/team-load';
import { TeamBattingTable } from '../_components/TeamBattingTable';

const row = (over: Partial<TeamPlayerStatRow>): TeamPlayerStatRow => ({
  playerId: 'p1',
  name: 'Pat Player',
  optedOut: false,
  pitched: false,
  plateAppearances: 10,
  inningsPitchedOuts: 0,
  stats: { avg: 0.3 },
  ...over,
});

describe('team page player tables', () => {
  it('should link a player name to the player page', () => {
    render(<TeamBattingTable slug="test" players={[row({})]} />);
    expect(screen.getByRole('link', { name: 'Pat Player' }).getAttribute('href')).toBe('/l/test/player/p1');
  });

  it('should not link an opted-out player', () => {
    render(<TeamBattingTable slug="test" players={[row({ playerId: 'p2', name: 'Kid K.', optedOut: true, stats: null, plateAppearances: null })]} />);
    expect(screen.getByText('Kid K.').closest('a')).toBeNull();
  });
});
