import {
  appendThrow,
  FIELDER_SPRAY_POSITIONS,
  fieldPointFromSpray,
  hardHitAnswerFrom,
  hardHitField,
  likeliestOutKind,
  nearestFielder,
  sprayFromFieldPoint,
  toggleHardHit,
  undoThrow,
} from '../batted-ball';

describe('sprayFromFieldPoint', () => {
  it('should put home plate at the bottom centre of the spray space', () => {
    expect(sprayFromFieldPoint(120, 185)).toEqual({ sprayX: 0.5, sprayY: 0 });
  });

  it('should match web at the left foul pole, clamping x to the edge', () => {
    const { sprayX, sprayY } = sprayFromFieldPoint(14, 79);
    expect(sprayX).toBe(0);
    expect(sprayY).toBeCloseTo(0.7067, 4);
  });

  it('should match web at the right foul pole, clamping x to the edge', () => {
    const { sprayX, sprayY } = sprayFromFieldPoint(226, 79);
    expect(sprayX).toBe(1);
    expect(sprayY).toBeCloseTo(0.7067, 4);
  });

  it('should put the deep centre-field wall at sprayY 1', () => {
    expect(sprayFromFieldPoint(120, 35)).toEqual({ sprayX: 0.5, sprayY: 1 });
  });

  it('should clamp a tap beyond the wall to sprayY 1', () => {
    expect(sprayFromFieldPoint(120, 5).sprayY).toBe(1);
  });

  it('should place first base where web does', () => {
    const { sprayX, sprayY } = sprayFromFieldPoint(165, 140);
    expect(sprayX).toBeCloseTo(0.8, 10);
    expect(sprayY).toBeCloseTo(0.3, 10);
  });
});

describe('fieldPointFromSpray', () => {
  it('should round-trip a point inside the field', () => {
    const { sprayX, sprayY } = sprayFromFieldPoint(165, 140);
    const { x, y } = fieldPointFromSpray(sprayX, sprayY);
    expect(x).toBeCloseTo(165, 10);
    expect(y).toBeCloseTo(140, 10);
  });
});

describe('nearestFielder', () => {
  it('should give a deep fly to centre to the centre fielder', () => {
    expect(nearestFielder(0.5, 0.97)).toBe(8);
  });

  it('should give a ball up the third-base line to the third baseman', () => {
    expect(nearestFielder(0.25, 0.33)).toBe(5);
  });

  it('should give a grounder nudged toward second but nearer short to the shortstop', () => {
    expect(nearestFielder(0.42, 0.58)).toBe(6);
  });

  it('should give a bunt near the plate to the catcher', () => {
    expect(nearestFielder(0.5, 0.06)).toBe(2);
  });
});

describe('appendThrow', () => {
  it('should add the next fielder to the sequence', () => {
    expect(appendThrow([6], 3)).toEqual([6, 3]);
  });

  it('should not grow past five positions', () => {
    expect(appendThrow([6, 4, 3, 4, 3], 1)).toEqual([6, 4, 3, 4, 3]);
  });

  it('should ignore a fielder throwing to himself', () => {
    expect(appendThrow([6], 6)).toEqual([6]);
  });

  it('should not mutate the sequence it was given', () => {
    const sequence = [6];
    appendThrow(sequence, 3);
    expect(sequence).toEqual([6]);
  });
});

describe('undoThrow', () => {
  it('should remove the last throw', () => {
    expect(undoThrow([6, 4, 3])).toEqual([6, 4]);
  });

  it('should never remove the first fielder', () => {
    expect(undoThrow([6])).toEqual([6]);
  });

  it('should leave an empty sequence empty', () => {
    expect(undoThrow([])).toEqual([]);
  });
});

describe('likeliestOutKind', () => {
  it('should call a ball at an outfielder a flyout', () => {
    for (const p of [7, 8, 9]) {
      const { sprayX, sprayY } = FIELDER_SPRAY_POSITIONS[p];
      expect(likeliestOutKind(sprayX, sprayY)).toBe('flyout');
    }
  });

  it('should call a ball at an infielder or the pitcher a groundout', () => {
    for (const p of [1, 3, 4, 5, 6]) {
      const { sprayX, sprayY } = FIELDER_SPRAY_POSITIONS[p];
      expect(likeliestOutKind(sprayX, sprayY)).toBe('groundout');
    }
  });

  it('should call a ball near home or in foul ground a popout', () => {
    expect(likeliestOutKind(0.5, 0.02)).toBe('popout');
    expect(likeliestOutKind(0.05, 0.3)).toBe('popout');
  });
});

describe('toggleHardHit', () => {
  it('should take the tapped answer when nothing was answered', () => {
    expect(toggleHardHit(null, true)).toBe(true);
    expect(toggleHardHit(null, false)).toBe(false);
  });

  it('should clear the answer when the same button is tapped again', () => {
    expect(toggleHardHit(true, true)).toBeNull();
    expect(toggleHardHit(false, false)).toBeNull();
  });

  it('should switch to the other answer', () => {
    expect(toggleHardHit(true, false)).toBe(false);
    expect(toggleHardHit(false, true)).toBe(true);
  });
});

describe('hardHitField', () => {
  it('should write no key when unanswered', () => {
    expect(hardHitField(null)).toEqual({});
    expect(hardHitField(undefined)).toEqual({});
  });

  it('should write the answer, No included', () => {
    expect(hardHitField(true)).toEqual({ hardHit: true });
    expect(hardHitField(false)).toEqual({ hardHit: false });
  });
});

describe('hardHitAnswerFrom', () => {
  it('should read a boolean answer', () => {
    expect(hardHitAnswerFrom({ hardHit: true })).toBe(true);
    expect(hardHitAnswerFrom({ hardHit: false })).toBe(false);
  });

  it('should be null without a boolean answer', () => {
    expect(hardHitAnswerFrom({ hardHit: 'yes' })).toBeNull();
    expect(hardHitAnswerFrom({})).toBeNull();
    expect(hardHitAnswerFrom(null)).toBeNull();
    expect(hardHitAnswerFrom(undefined)).toBeNull();
  });
});
