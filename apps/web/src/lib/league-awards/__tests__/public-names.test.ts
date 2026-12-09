import { awardPlayerLinkable, awardPlayerName } from '../public-names';

describe('awardPlayerName', () => {
  it('should show "Derek C." to signed-out viewers and "Derek Chen" to signed-in ones', () => {
    const player = { firstName: 'Derek', lastName: 'Chen', copiedName: 'Derek Chen' };
    expect(awardPlayerName(player, false)).toBe('Derek C.');
    expect(awardPlayerName(player, true)).toBe('Derek Chen');
  });

  it('should fall back to the copied name when the player row is gone', () => {
    const gone = { firstName: null, lastName: null, copiedName: 'Ana Maria Ruiz' };
    expect(awardPlayerName(gone, true)).toBe('Ana Maria Ruiz');
    expect(awardPlayerName(gone, false)).toBe('Ana M.');
  });
});

describe('awardPlayerLinkable', () => {
  it('should not link an opted-out player for a signed-out viewer, nor a winner whose player row is gone', () => {
    expect(awardPlayerLinkable({ playerId: 'p1', optedOut: true }, false)).toBe(false);
    expect(awardPlayerLinkable({ playerId: 'p1', optedOut: true }, true)).toBe(true);
    expect(awardPlayerLinkable({ playerId: 'p1', optedOut: false }, false)).toBe(true);
    expect(awardPlayerLinkable({ playerId: null, optedOut: false }, true)).toBe(false);
  });
});
