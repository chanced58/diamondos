import { EMPTY_FIELD_PLAY, dropFielder } from '@baseball/shared';
import {
  battedBallExtra,
  fieldControls,
  keepsHardHitAnswer,
  undoFielding,
  withoutField,
  withThrowsFrom,
} from '../batted-ball-extra';

const spray = { sprayX: 0.4, sprayY: 0.7 };
const noFielder = { ...EMPTY_FIELD_PLAY, location: spray };
const shortstop = dropFielder(6, spray);

describe('battedBallExtra', () => {
  it('should write the answer the scorer gave', () => {
    expect(battedBallExtra({ play: EMPTY_FIELD_PLAY, hardHit: true, result: 'out' })).toEqual({ hardHit: true });
    expect(battedBallExtra({ play: EMPTY_FIELD_PLAY, hardHit: false, result: 'single' })).toEqual({ hardHit: false });
  });

  it('should leave the key out when unanswered', () => {
    expect(battedBallExtra({ play: EMPTY_FIELD_PLAY, hardHit: null, result: 'single' })).not.toHaveProperty('hardHit');
  });

  it('should write the spray point only when there is one', () => {
    expect(battedBallExtra({ play: noFielder, hardHit: true, result: 'double' })).toEqual({
      sprayX: 0.4, sprayY: 0.7, hardHit: true,
    });
    const without = battedBallExtra({ play: EMPTY_FIELD_PLAY, hardHit: null, result: 'double' });
    expect(Object.keys(without)).toEqual([]);
  });

  it.each(['home_run', 'sacrifice_bunt'])('should drop the answer but keep the spray point on a %s', (result) => {
    const extra = battedBallExtra({ play: noFielder, hardHit: true, result });
    expect(extra).toEqual({ sprayX: 0.4, sprayY: 0.7 });
    expect(extra).not.toHaveProperty('hardHit');
  });

  it('should keep the answer on a sacrifice fly', () => {
    expect(battedBallExtra({ play: EMPTY_FIELD_PLAY, hardHit: true, result: 'sacrifice_fly' })).toEqual({ hardHit: true });
  });
});

describe('battedBallExtra on a ball someone fielded', () => {
  it.each(['single', 'double', 'triple'])('should save the first fielder on a %s', (result) => {
    expect(battedBallExtra({ play: shortstop, hardHit: null, result })).toEqual({
      sprayX: 0.4, sprayY: 0.7, fieldingSequence: [6],
    });
  });

  it('should save only the first fielder of a hit, not throws left from an earlier step', () => {
    const play = { ...shortstop, sequence: [6, 4, 3] };
    expect(battedBallExtra({ play, hardHit: null, result: 'single' }).fieldingSequence).toEqual([6]);
  });

  it.each(['home_run', 'out', 'double_play', 'triple_play', 'field_choice', 'error', 'sacrifice_fly', 'sacrifice_bunt'])(
    'should leave the fielders out of the extra fields on a %s',
    (result) => {
      expect(battedBallExtra({ play: shortstop, hardHit: null, result })).toEqual(spray);
    },
  );

  it('should save no fielder without a location or a first fielder', () => {
    const unplaced = { ...EMPTY_FIELD_PLAY, firstFielder: 6 };
    expect(battedBallExtra({ play: unplaced, hardHit: null, result: 'single' })).toEqual({});
    expect(battedBallExtra({ play: noFielder, hardHit: null, result: 'single' })).toEqual(spray);
  });
});

describe('withThrowsFrom', () => {
  it('should start the throws from the first fielder', () => {
    expect(withThrowsFrom({ ...shortstop, sequence: [6, 4] })).toEqual(shortstop);
  });

  it('should start with no throws when nobody is first', () => {
    expect(withThrowsFrom({ ...noFielder, sequence: [4] })).toEqual(noFielder);
  });

  it('should keep the throws already entered', () => {
    expect(withThrowsFrom(shortstop, [6, 4, 3])).toEqual({ ...shortstop, sequence: [6, 4, 3] });
  });

  it('should keep a skipped sequence empty', () => {
    expect(withThrowsFrom(shortstop, [])).toEqual({ ...shortstop, sequence: [] });
  });
});

describe('withoutField', () => {
  it('should forget the ball and its first fielder but keep the throws', () => {
    expect(withoutField({ ...shortstop, sequence: [6, 4, 3] })).toEqual({
      location: null, firstFielder: null, sequence: [6, 4, 3],
    });
  });
});

describe('fieldControls', () => {
  const resultStep = {
    pendingResult: null,
    fieldingSequencePending: false,
    errorPending: false,
    sacChoicePending: false,
    fcRunnerOutPending: false,
  };

  it('should pick the first fielder and offer Clear on the result step', () => {
    expect(fieldControls(resultStep)).toEqual({ taps: 'first_fielder', locked: false, canClear: true });
  });

  it.each([
    ['trajectory', { pendingResult: 'single' }],
    ['error', { errorPending: true }],
  ])('should pick the first fielder without Clear on the %s step', (_step, pending) => {
    expect(fieldControls({ ...resultStep, ...pending })).toEqual({
      taps: 'first_fielder', locked: false, canClear: false,
    });
  });

  it('should add throws on the fielding play order', () => {
    expect(fieldControls({ ...resultStep, fieldingSequencePending: true })).toEqual({
      taps: 'throws', locked: false, canClear: false,
    });
  });

  it.each([
    ['sacrifice', { sacChoicePending: true }],
    ['fielder\'s choice runner', { fcRunnerOutPending: true }],
  ])('should lock the field on the %s question', (_step, pending) => {
    const controls = fieldControls({ ...resultStep, ...pending });
    expect(controls.locked).toBe(true);
    expect(controls.canClear).toBe(false);
  });
});

describe('undoFielding', () => {
  it('should never take off the first fielder while the field is showing', () => {
    expect(undoFielding([6, 4], true)).toEqual([6]);
    expect(undoFielding([6], true)).toEqual([6]);
  });

  it('should take off any fielder tapped on the grid', () => {
    expect(undoFielding([6], false)).toEqual([]);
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
