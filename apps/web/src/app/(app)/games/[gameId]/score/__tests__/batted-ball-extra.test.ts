import { battedBallExtra, keepsHardHitAnswer } from '../batted-ball-extra';

const spray = { x: 0.4, y: 0.7 };

describe('battedBallExtra', () => {
  it('should write the answer the scorer gave', () => {
    expect(battedBallExtra({ sprayPoint: null, hardHit: true, result: 'out' })).toEqual({ hardHit: true });
    expect(battedBallExtra({ sprayPoint: null, hardHit: false, result: 'single' })).toEqual({ hardHit: false });
  });

  it('should leave the key out when unanswered', () => {
    expect(battedBallExtra({ sprayPoint: null, hardHit: null, result: 'single' })).not.toHaveProperty('hardHit');
  });

  it('should write the spray point only when there is one', () => {
    expect(battedBallExtra({ sprayPoint: spray, hardHit: true, result: 'double' })).toEqual({
      sprayX: 0.4, sprayY: 0.7, hardHit: true,
    });
    const without = battedBallExtra({ sprayPoint: null, hardHit: null, result: 'double' });
    expect(Object.keys(without)).toEqual([]);
  });

  it.each(['home_run', 'sacrifice_bunt'])('should drop the answer but keep the spray point on a %s', (result) => {
    const extra = battedBallExtra({ sprayPoint: spray, hardHit: true, result });
    expect(extra).toEqual({ sprayX: 0.4, sprayY: 0.7 });
    expect(extra).not.toHaveProperty('hardHit');
  });

  it('should keep the answer on a sacrifice fly', () => {
    expect(battedBallExtra({ sprayPoint: null, hardHit: true, result: 'sacrifice_fly' })).toEqual({ hardHit: true });
  });
});

describe('keepsHardHitAnswer', () => {
  it('should keep the answer when In Play resumes at the fielding sequence or the sacrifice question', () => {
    expect(keepsHardHitAnswer({ fieldingSequencePending: true, sacChoicePending: false })).toBe(true);
    expect(keepsHardHitAnswer({ fieldingSequencePending: false, sacChoicePending: true })).toBe(true);
  });

  it('should start blank when In Play opens on the result buttons', () => {
    expect(keepsHardHitAnswer({ fieldingSequencePending: false, sacChoicePending: false })).toBe(false);
  });
});
