import { addBatterCandidates } from '../add-batter-candidates';

describe('addBatterCandidates', () => {
  const roster = [
    { id: 'batting', name: 'In the order' },
    { id: 'replaced-starter', name: 'Replaced by a pinch hitter' },
    { id: 'dropped', name: 'Dropped batter' },
    { id: 'bench', name: 'On the bench' },
  ];

  it('should offer only players who never batted this game and were not dropped', () => {
    const candidates = addBatterCandidates(roster, {
      battingOrderIds: ['batting'],
      droppedIds: ['dropped'],
      // Every player who has held a slot: starters (the replaced one included)
      // and earlier additions.
      historyIds: ['batting', 'replaced-starter'],
    });
    expect(candidates.map((p) => p.id)).toEqual(['bench']);
  });
});
