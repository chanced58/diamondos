import { directResultHardHit } from '../correction-hard-hit';

describe('directResultHardHit', () => {
  it('should keep the answer on a sacrifice fly', () => {
    expect(directResultHardHit('sacrifice_fly', true)).toEqual({ hardHit: true });
    expect(directResultHardHit('sacrifice_fly', false)).toEqual({ hardHit: false });
    expect(directResultHardHit('sacrifice_fly', null)).toEqual({});
  });

  it('should write no answer on any other direct result', () => {
    for (const result of ['sacrifice_bunt', 'walk', 'hit_by_pitch', 'strikeout']) {
      expect(directResultHardHit(result, true)).toEqual({});
    }
  });
});
