import { eventsSinceLastReset, hasStartedSinceLastReset } from '../since-last-reset';

const event = (sequenceNumber: number, eventType: string) => ({ sequenceNumber, eventType });

describe('eventsSinceLastReset', () => {
  it('should keep every event of a game that was never reset', () => {
    const events = [event(1, 'game_start'), event(2, 'pitch_thrown')];
    expect(eventsSinceLastReset(events)).toEqual(events);
  });

  it('should drop the start of a game that was started and then reset', () => {
    expect(eventsSinceLastReset([event(1, 'game_start'), event(2, 'game_reset')])).toEqual([]);
  });

  it('should keep only the events after the last of several resets', () => {
    const events = [
      event(1, 'game_start'), event(2, 'game_reset'),
      event(3, 'game_start'), event(4, 'game_reset'),
      event(5, 'game_start'), event(6, 'pitch_thrown'),
    ];
    expect(eventsSinceLastReset(events)).toEqual([event(5, 'game_start'), event(6, 'pitch_thrown')]);
  });
});

describe('hasStartedSinceLastReset', () => {
  it('should be false for a game started and then reset, so it can start again', () => {
    expect(hasStartedSinceLastReset([event(1, 'game_start'), event(2, 'game_reset')])).toBe(false);
  });

  it('should be true for a game started after its last reset', () => {
    expect(hasStartedSinceLastReset([event(1, 'game_start'), event(2, 'game_reset'), event(3, 'game_start')])).toBe(true);
  });

  it('should be false for a game never started', () => {
    expect(hasStartedSinceLastReset([])).toBe(false);
  });
});
