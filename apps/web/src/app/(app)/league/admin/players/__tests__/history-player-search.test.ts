import type { HistoricalLeaguePlayer } from '@baseball/shared';
import { filterHistoryPlayers, historyPlayerLabel } from '../history-player-search';

const player = (overrides: Partial<HistoricalLeaguePlayer>): HistoricalLeaguePlayer => ({
  playerId: 'p1',
  firstName: 'Pat',
  lastName: 'Imported',
  jerseyNumber: 9,
  lastTeamName: 'Eagles',
  lastSeason: '2025',
  seasons: ['2025'],
  ...overrides,
});

describe('filterHistoryPlayers', () => {
  const players = [
    player({ playerId: 'p1' }),
    player({ playerId: 'p2', firstName: 'Olga', lastName: 'Alder', jerseyNumber: 12 }),
    player({ playerId: 'p3', firstName: 'Ned', lastName: 'Nonumber', jerseyNumber: null }),
  ];

  it('should return every player for an empty search', () => {
    expect(filterHistoryPlayers(players, '  ')).toHaveLength(3);
  });

  it('should match the full name case-insensitively', () => {
    expect(filterHistoryPlayers(players, 'pat imp').map((p) => p.playerId)).toEqual(['p1']);
  });

  it('should match a jersey number written with #', () => {
    expect(filterHistoryPlayers(players, '#12').map((p) => p.playerId)).toEqual(['p2']);
  });

  it('should not match a player with no jersey on a bare #', () => {
    expect(filterHistoryPlayers(players, '#').map((p) => p.playerId)).toEqual(['p1', 'p2']);
  });
});

describe('historyPlayerLabel', () => {
  it('should name the player, jersey, last team and season', () => {
    expect(historyPlayerLabel(player({}))).toBe('Pat Imported #9 — Eagles, 2025');
  });

  it('should leave out what is missing', () => {
    expect(historyPlayerLabel(player({ jerseyNumber: null, lastTeamName: null }))).toBe('Pat Imported — 2025');
  });
});
