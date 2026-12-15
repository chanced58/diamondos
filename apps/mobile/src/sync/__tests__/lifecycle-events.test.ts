import { activeLifecycleEvents } from '../lifecycle-events';

const event = (gameRemoteId: string, sequenceNumber: number, eventType: string, payload: unknown = {}) => ({
  gameRemoteId, sequenceNumber, eventType, payload, remoteId: `${gameRemoteId}-${sequenceNumber}`,
});

describe('activeLifecycleEvents', () => {
  it('should count a game started on the device', () => {
    const { startedGames } = activeLifecycleEvents([event('g1', 1, 'game_start')]);
    expect([...startedGames]).toEqual(['g1']);
  });

  it('should not count a start from before the game was reset', () => {
    const { startedGames } = activeLifecycleEvents([event('g1', 1, 'game_start'), event('g1', 2, 'game_reset')]);
    expect(startedGames.size).toBe(0);
  });

  it('should count a start made after a reset', () => {
    const { startedGames } = activeLifecycleEvents([
      event('g1', 1, 'game_start'), event('g1', 2, 'game_reset'), event('g1', 3, 'game_start'),
    ]);
    expect([...startedGames]).toEqual(['g1']);
  });

  it('should not finalize from an end recorded before a reset', () => {
    const { endEventByGame } = activeLifecycleEvents([
      event('g1', 1, 'game_start'), event('g1', 9, 'game_end'), event('g1', 10, 'game_reset'),
    ]);
    expect(endEventByGame.size).toBe(0);
  });

  it('should apply a reset only to its own game', () => {
    const { startedGames } = activeLifecycleEvents([
      event('g1', 1, 'game_start'), event('g2', 1, 'game_start'), event('g2', 2, 'game_reset'),
    ]);
    expect([...startedGames]).toEqual(['g1']);
  });

  it('should ignore a voided start', () => {
    const { startedGames } = activeLifecycleEvents([
      event('g1', 1, 'game_start'), event('g1', 2, 'event_voided', { voidedEventId: 'g1-1' }),
    ]);
    expect(startedGames.size).toBe(0);
  });

  it('should name the session of each game by its last reset', () => {
    const { sessionByGame } = activeLifecycleEvents([
      event('g1', 1, 'game_start'), event('g2', 1, 'game_start'), event('g2', 5, 'game_reset'), event('g2', 6, 'game_start'),
    ]);
    expect(sessionByGame.get('g1')).toBe(-1);
    expect(sessionByGame.get('g2')).toBe(5);
  });
});
