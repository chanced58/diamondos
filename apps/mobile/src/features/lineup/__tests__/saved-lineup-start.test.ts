import { isSavedLineupUnchanged, savedLineupForStart, type ExistingLineupRow } from '../lineup-wizard';

const roster = ['p1', 'p2', 'p3', 'pitcher'];
const batter = (playerRemoteId: string, battingOrder: number, isGuest = false): ExistingLineupRow => ({
  playerRemoteId, battingOrder, startingPosition: null, isGuest,
});
const pitcherRow: ExistingLineupRow = { playerRemoteId: 'pitcher', battingOrder: null, startingPosition: 'pitcher', isGuest: false };

describe('savedLineupForStart', () => {
  it('should offer the saved lineup when its pitcher and batters are on the roster', () => {
    expect(savedLineupForStart({ rows: [batter('p2', 2), batter('p1', 1), batter('p3', 3), pitcherRow], rosterIds: roster }))
      .toEqual({ pitcherId: 'pitcher', battingOrder: ['p1', 'p2', 'p3'], slottedOrder: ['p1', 'p2', 'p3'] });
  });

  it('should keep a guest in its saved slot, so the guest in slot 1 leads off', () => {
    expect(savedLineupForStart({ rows: [batter('guest', 1, true), batter('p1', 2), batter('p2', 3), pitcherRow], rosterIds: roster }))
      .toEqual({ pitcherId: 'pitcher', battingOrder: ['p1', 'p2'], slottedOrder: ['guest', 'p1', 'p2'] });
  });

  it('should offer nothing when no pitcher is saved', () => {
    expect(savedLineupForStart({ rows: [batter('p1', 1)], rosterIds: roster })).toBeNull();
  });

  it('should offer nothing when no roster batter is saved', () => {
    expect(savedLineupForStart({ rows: [pitcherRow], rosterIds: roster })).toBeNull();
    expect(savedLineupForStart({ rows: [batter('guest', 1, true), pitcherRow], rosterIds: roster })).toBeNull();
  });

  it('should offer nothing while the roster has not loaded', () => {
    expect(savedLineupForStart({ rows: [batter('p1', 1), pitcherRow], rosterIds: [] })).toBeNull();
  });

  it('should offer nothing when a saved player is no longer on the roster', () => {
    expect(savedLineupForStart({ rows: [batter('p1', 1), batter('gone', 2), pitcherRow], rosterIds: roster })).toBeNull();
    expect(savedLineupForStart({
      rows: [batter('p1', 1), { ...pitcherRow, playerRemoteId: 'gone' }], rosterIds: roster,
    })).toBeNull();
  });
});

describe('isSavedLineupUnchanged', () => {
  const saved = { pitcherId: 'pitcher', battingOrder: ['p1', 'p2'], slottedOrder: ['guest', 'p1', 'p2'] };

  it('should be true when the wizard submits the saved pitcher and order', () => {
    expect(isSavedLineupUnchanged(saved, 'pitcher', ['p1', 'p2'])).toBe(true);
  });

  it('should be false when the coach changed the order or the pitcher', () => {
    expect(isSavedLineupUnchanged(saved, 'pitcher', ['p2', 'p1'])).toBe(false);
    expect(isSavedLineupUnchanged(saved, 'pitcher', ['p1'])).toBe(false);
    expect(isSavedLineupUnchanged(saved, 'p3', ['p1', 'p2'])).toBe(false);
  });

  it('should be false with no saved lineup', () => {
    expect(isSavedLineupUnchanged(null, 'pitcher', ['p1'])).toBe(false);
  });
});
