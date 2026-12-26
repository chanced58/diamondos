import { fieldingSequenceLabel, suggestFieldingSequences } from '../fielding-suggestions';

describe('suggestFieldingSequences', () => {
  it('should suggest the throw to first on a groundout', () => {
    expect(suggestFieldingSequences({ play: 'out', outKind: 'groundout', firstFielder: 6 })).toEqual([[6, 3]]);
    expect(suggestFieldingSequences({ play: 'out', outKind: 'groundout', firstFielder: 1 })).toEqual([[1, 3]]);
  });

  it('should suggest unassisted then 3-1 for a first baseman groundout', () => {
    expect(suggestFieldingSequences({ play: 'out', outKind: 'groundout', firstFielder: 3 })).toEqual([[3], [3, 1]]);
  });

  it('should suggest the catch for fly, line and pop outs', () => {
    for (const outKind of ['flyout', 'lineout', 'popout'] as const) {
      expect(suggestFieldingSequences({ play: 'out', outKind, firstFielder: 8 })).toEqual([[8]]);
    }
  });

  it('should suggest nothing for an out without a fielder or a kind', () => {
    expect(suggestFieldingSequences({ play: 'out', outKind: 'groundout', firstFielder: null })).toEqual([]);
    expect(suggestFieldingSequences({ play: 'out', outKind: null, firstFielder: 6 })).toEqual([]);
  });

  it('should suggest the bunt plays, led by the fielder', () => {
    expect(suggestFieldingSequences({ play: 'sac_bunt', firstFielder: 1 })).toEqual([[1, 3]]);
    expect(suggestFieldingSequences({ play: 'sac_bunt', firstFielder: 3 })).toEqual([[3, 4], [3]]);
    expect(suggestFieldingSequences({ play: 'sac_bunt', firstFielder: null })).toEqual([[1, 3], [2, 3], [5, 3]]);
  });

  it('should suggest the catch on a sac fly', () => {
    expect(suggestFieldingSequences({ play: 'sac_fly', firstFielder: 9 })).toEqual([[9]]);
  });

  it('should suggest the standard ground-ball double play for the first fielder', () => {
    expect(suggestFieldingSequences({ play: 'double_play', firstFielder: 6 })).toEqual([[6, 4, 3]]);
    expect(suggestFieldingSequences({ play: 'double_play', firstFielder: 4 })).toEqual([[4, 6, 3]]);
    expect(suggestFieldingSequences({ play: 'double_play', firstFielder: 5 })).toEqual([[5, 4, 3]]);
    expect(suggestFieldingSequences({ play: 'double_play', firstFielder: 1 })).toEqual([[1, 6, 3]]);
    expect(suggestFieldingSequences({ play: 'double_play', firstFielder: 3 })).toEqual([[3, 6, 3]]);
    expect(suggestFieldingSequences({ play: 'double_play', firstFielder: null })).toEqual([[6, 4, 3], [4, 6, 3], [5, 4, 3]]);
  });

  it('should suggest nothing for a triple play', () => {
    expect(suggestFieldingSequences({ play: 'triple_play' })).toEqual([]);
  });

  it('should suggest the direct throw and the relay for a runner thrown out on a hit', () => {
    expect(suggestFieldingSequences({ play: 'runner_thrown_out', fromBase: 2, firstFielder: 7 })).toEqual([[7, 2], [7, 6, 2]]);
    expect(suggestFieldingSequences({ play: 'runner_thrown_out', fromBase: 1, firstFielder: 9 })).toEqual([[9, 5], [9, 4, 5]]);
    expect(suggestFieldingSequences({ play: 'runner_thrown_out', fromBase: 3, firstFielder: 6 })).toEqual([[6, 2]]);
    expect(suggestFieldingSequences({ play: 'runner_thrown_out', fromBase: 2, firstFielder: null })).toEqual([]);
  });

  it('should suggest an unassisted tag, never a throw to himself, when the fielder covers the base', () => {
    expect(suggestFieldingSequences({ play: 'runner_thrown_out', fromBase: 1, firstFielder: 5 })).toEqual([[5]]);
    expect(suggestFieldingSequences({ play: 'runner_thrown_out', fromBase: 3, firstFielder: 2 })).toEqual([[2]]);
  });

  it('should throw to the base the runner was put out at when it is known', () => {
    expect(suggestFieldingSequences({ play: 'runner_thrown_out', fromBase: 1, atBase: 2, firstFielder: 1 })).toEqual([[1, 6], [1, 4]]);
    expect(suggestFieldingSequences({ play: 'runner_thrown_out', fromBase: 1, atBase: 2, firstFielder: 6 })).toEqual([[6, 4], [6]]);
    expect(suggestFieldingSequences({ play: 'runner_thrown_out', fromBase: 1, atBase: 2, firstFielder: 8 })).toEqual([[8, 6], [8, 4]]);
    expect(suggestFieldingSequences({ play: 'runner_thrown_out', fromBase: 2, atBase: 3, firstFielder: 8 })).toEqual([[8, 5], [8, 6, 5]]);
    expect(suggestFieldingSequences({ play: 'runner_thrown_out', fromBase: 1, atBase: 4, firstFielder: 1 })).toEqual([[1, 2]]);
  });

  it('should suggest the caught-stealing plays for the base being stolen', () => {
    expect(suggestFieldingSequences({ play: 'caught_stealing', fromBase: 1 })).toEqual([[2, 4], [2, 6]]);
    expect(suggestFieldingSequences({ play: 'caught_stealing', fromBase: 2 })).toEqual([[2, 5], [2, 6]]);
    expect(suggestFieldingSequences({ play: 'caught_stealing', fromBase: 3 })).toEqual([[2], [1, 2]]);
    expect(suggestFieldingSequences({ play: 'runner_out', fromBase: 1 })).toEqual([[2, 4], [2, 6]]);
  });

  it('should hand back copies a caller can change without touching the table', () => {
    const first = suggestFieldingSequences({ play: 'caught_stealing', fromBase: 1 });
    first[0].push(9);
    expect(suggestFieldingSequences({ play: 'caught_stealing', fromBase: 1 })).toEqual([[2, 4], [2, 6]]);
  });
});

describe('fieldingSequenceLabel', () => {
  it('should write single-fielder outs in scorebook notation', () => {
    expect(fieldingSequenceLabel([3], 'groundout')).toBe('3U');
    expect(fieldingSequenceLabel([8], 'flyout')).toBe('F8');
    expect(fieldingSequenceLabel([6], 'lineout')).toBe('L6');
    expect(fieldingSequenceLabel([4], 'popout')).toBe('P4');
    expect(fieldingSequenceLabel([2])).toBe('2');
  });

  it('should hyphenate a sequence with throws', () => {
    expect(fieldingSequenceLabel([6, 4, 3], 'groundout')).toBe('6-4-3');
  });
});
