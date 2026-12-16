import {
  incomingSubstituteRefusal,
  lineupExtensionCandidates,
  substitutionLineupIds,
} from '../sub-eligibility';

describe('substitutionLineupIds', () => {
  it('should count the batting order and our non-batting rows as in the game', () => {
    const ids = substitutionLineupIds([{ playerId: 'a' }, { playerId: 'b' }], ['pitcher']);
    expect([...ids].sort()).toEqual(['a', 'b', 'pitcher']);
  });

  it('should skip a slot with no player', () => {
    expect([...substitutionLineupIds([{ playerId: null }, { playerId: 'a' }])]).toEqual(['a']);
  });
});

describe('incomingSubstituteRefusal', () => {
  it('should allow a bench player', () => {
    expect(incomingSubstituteRefusal('bench', new Set(['a']), [])).toBeNull();
  });

  it('should refuse a player another scorer has since put in the game', () => {
    // Selected while on the bench; a phone then subbed him into another slot.
    expect(incomingSubstituteRefusal('bench', new Set(['a', 'bench']), [])).toBe('in_game');
  });

  it('should refuse a dropped batter', () => {
    expect(incomingSubstituteRefusal('gone', new Set(['a']), ['gone'])).toBe('dropped');
  });
});

describe('lineupExtensionCandidates', () => {
  const roster = [
    { id: 'active', name: 'A' },
    { id: 'starter-replaced', name: 'B' },
    { id: 'dropped-pinch-hitter', name: 'C' },
    { id: 'bench', name: 'D' },
    { id: null, name: 'E' },
  ];

  it('should offer only players never in the order and never dropped', () => {
    const candidates = lineupExtensionCandidates(roster, {
      activeIds: new Set(['active']),
      historicalIds: new Set(['starter-replaced']),
      droppedIds: ['dropped-pinch-hitter'],
    });
    expect(candidates.map((p) => p.id)).toEqual(['bench']);
  });
});
