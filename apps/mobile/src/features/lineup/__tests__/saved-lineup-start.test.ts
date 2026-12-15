import { savedLineupForStart } from '../lineup-wizard';

const roster = ['p1', 'p2', 'p3', 'pitcher'];

describe('savedLineupForStart', () => {
  it('should offer the saved lineup when its pitcher and batters are on the roster', () => {
    expect(savedLineupForStart({ pitcherId: 'pitcher', battingOrder: ['p1', 'p2', 'p3'], rosterIds: roster }))
      .toEqual({ pitcherId: 'pitcher', battingOrder: ['p1', 'p2', 'p3'] });
  });

  it('should offer nothing when no pitcher is saved', () => {
    expect(savedLineupForStart({ pitcherId: null, battingOrder: ['p1'], rosterIds: roster })).toBeNull();
  });

  it('should offer nothing when no batting order is saved', () => {
    expect(savedLineupForStart({ pitcherId: 'pitcher', battingOrder: [], rosterIds: roster })).toBeNull();
  });

  it('should offer nothing while the roster has not loaded', () => {
    expect(savedLineupForStart({ pitcherId: 'pitcher', battingOrder: ['p1'], rosterIds: [] })).toBeNull();
  });

  it('should offer nothing when a saved player is no longer on the roster', () => {
    expect(savedLineupForStart({ pitcherId: 'pitcher', battingOrder: ['p1', 'gone'], rosterIds: roster })).toBeNull();
    expect(savedLineupForStart({ pitcherId: 'gone', battingOrder: ['p1'], rosterIds: roster })).toBeNull();
  });
});
