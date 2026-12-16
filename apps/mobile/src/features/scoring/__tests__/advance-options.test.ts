import { fartherBases } from '../advance-options';

describe('fartherBases', () => {
  it('should offer every base ahead when the path is clear', () => {
    expect(fartherBases(2, [])).toEqual([3, 4]);
  });

  it('should stop before a base a runner holds', () => {
    expect(fartherBases(2, [3])).toEqual([]);
    expect(fartherBases(3, [])).toEqual([4]);
  });

  it('should ignore runners behind', () => {
    expect(fartherBases(2, [1])).toEqual([3, 4]);
  });
});
