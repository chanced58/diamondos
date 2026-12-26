import { render, fireEvent, screen, act } from '@testing-library/react-native';
import { HitType, HitTrajectory } from '@baseball/shared';
import { PitchInput } from '../PitchInput';

jest.mock('react-native-svg', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  const Stub = (props: { children?: import('react').ReactNode }) => React.createElement(View, null, props.children);
  return { __esModule: true, default: Stub, Rect: Stub, Path: Stub, Circle: Stub, Polygon: Stub, Line: Stub };
});

/**
 * Real RN `TouchableOpacity` and `Modal` start `Animated.timing` fades on
 * mount/visibility/disabled changes — exactly what the throw-step and
 * runner-picker modals do here. Those animations run on real timers via the
 * rAF-over-setTimeout polyfill in RN's jest setup, so left unflushed they
 * keep ticking past the end of the synchronous test body and update state
 * outside of `act()`. Fake timers plus a flush after every press keep each
 * animation's frames inside `act()`, so it settles before the test (and the
 * suite) moves on. See FieldLocationModal.test.tsx for the same pattern.
 */
beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  act(() => {
    jest.runOnlyPendingTimers();
  });
  jest.useRealTimers();
});

/** `fireEvent.press`, then settle any Animated timing it started. */
function press(element: unknown, ...data: unknown[]) {
  fireEvent.press(element as never, ...(data as []));
  act(() => {
    jest.runOnlyPendingTimers();
  });
}

function noop() {}

/** Bases empty, nobody out: no sacrifice is possible, so an Out records straight through. */
function baseProps(overrides: Record<string, unknown> = {}) {
  return {
    onRecordPitch: jest.fn(),
    onRecordHit: jest.fn(),
    onRecordOut: jest.fn(),
    onRecordStrikeout: noop,
    onRecordError: jest.fn(),
    onRecordCatcherInterference: jest.fn(),
    onRecordSacFly: noop,
    onRecordSacBunt: noop,
    onRecordFieldersChoice: noop,
    onRecordRunnerOut: noop,
    onRecordWildPitch: noop,
    onRecordPassedBall: noop,
    onRecordBalk: noop,
    onRecordDoublePlay: noop,
    onRecordTriplePlay: noop,
    onRecordPitchingChange: noop,
    onRecordPinchHitter: noop,
    roster: [],
    onUndoLastEvent: noop,
    runnersOnBase: [] as { base: 1 | 2 | 3; runnerId: string }[],
    sacFlyEligible: false,
    sacBuntEligible: false,
    doublePlayEligible: false,
    triplePlayEligible: false,
    sacEligibilityForTrajectory: () => ({ sacFly: false, sacBunt: false }),
    trackHitLocation: true,
    onBattedBall: jest.fn(),
    ...overrides,
  };
}

/** Presses the pressable ancestor of `label` — "Out" and "Error" are both group headings or titles and buttons. */
function pressButtonLabeled(label: string) {
  const pressable = screen.getAllByText(label).find((node) => {
    let el: typeof node.parent = node.parent;
    while (el) {
      if (typeof el.props?.onPress === 'function') return true;
      el = el.parent;
    }
    return false;
  });
  if (!pressable) throw new Error(`No pressable ancestor found for text "${label}"`);
  press(pressable);
}

/** Lays the field out at the drawing's own size and taps a point in it. */
function tapField(x: number, y: number) {
  fireEvent(screen.getByTestId('field-diagram-frame'), 'layout', {
    nativeEvent: { layout: { width: 240, height: 200 } },
  });
  press(screen.getByTestId('field-diagram'), { nativeEvent: { locationX: x, locationY: y } });
}

/** (99, 98) in the 240×200 drawing is spray (0.36, 0.58): the shortstop's spot. Then Next. */
function placeAtShortAndContinue() {
  tapField(99, 98);
  press(screen.getByText('Next'));
}

/** An out is entered in the pop-up itself: place the ball at short, no Next. */
function placeAtShort() {
  tapField(99, 98);
}

/** A touch with no movement on a fielder's circle. */
function tapFielder(position: number) {
  const marker = screen.getByTestId(`fielder-marker-${position}`);
  fireEvent(marker, 'responderGrant', { nativeEvent: { pageX: 0, pageY: 0 } });
  fireEvent(marker, 'responderRelease', { nativeEvent: { pageX: 0, pageY: 0 } });
}

describe('PitchInput hit location — outcome first', () => {
  it('should open the outcome sheet, not the field, on In play', () => {
    render(<PitchInput {...baseProps()} />);
    press(screen.getByText('In play'));
    expect(screen.getByText('What happened to the batter?')).toBeTruthy();
    expect(screen.queryByText('Where did it go?')).toBeNull();
  });

  it('should open no field and record no location when the game does not track hit location', () => {
    const onBattedBall = jest.fn();
    const onRecordHit = jest.fn();
    render(<PitchInput {...baseProps({ trackHitLocation: false, onBattedBall, onRecordHit })} />);
    press(screen.getByText('In play'));
    press(screen.getByText('1B'));
    expect(screen.queryByText('Where did it go?')).toBeNull();
    press(screen.getByText('Ground ball'));
    expect(onBattedBall).toHaveBeenCalledWith({});
    expect(onRecordHit).toHaveBeenCalledWith(HitType.SINGLE, HitTrajectory.GROUND_BALL);
  });

  it('should open the field right after Out and record a 6-3 groundout from the suggestion', () => {
    const calls: string[] = [];
    const onBattedBall = jest.fn(() => calls.push('battedBall'));
    const onRecordOut = jest.fn(() => calls.push('out'));
    render(<PitchInput {...baseProps({ onBattedBall, onRecordOut })} />);

    press(screen.getByText('In play'));
    pressButtonLabeled('Out');
    expect(screen.getByText('Where did it go?')).toBeTruthy();

    placeAtShort();
    press(screen.getByTestId('suggestion-6-3'));
    expect(screen.queryByText('Groundout')).toBeNull();
    expect(screen.queryByTestId('play-record')).toBeNull();

    expect(onBattedBall).toHaveBeenCalledWith({
      sprayX: expect.closeTo(0.36, 6),
      sprayY: expect.closeTo(0.58, 6),
      fieldingSequence: [6, 3],
    });
    expect(onRecordOut).toHaveBeenCalledWith('groundout');
    expect(calls).toEqual(['battedBall', 'out']);
  });

  it('should record a home run location with no fielder and offer no fielders', () => {
    const onBattedBall = jest.fn();
    const onRecordHit = jest.fn();
    render(<PitchInput {...baseProps({ onBattedBall, onRecordHit })} />);

    press(screen.getByText('In play'));
    press(screen.getByText('HR'));
    tapField(120, 10);
    expect(screen.queryByTestId('fielder-marker-8')).toBeNull();
    press(screen.getByText('Next'));
    expect(onRecordHit).not.toHaveBeenCalled();
    press(screen.getByText('Fly ball'));

    expect(onBattedBall).toHaveBeenCalledWith({ sprayX: 0.5, sprayY: 1 });
    expect(onRecordHit).toHaveBeenCalledWith(HitType.HOME_RUN, HitTrajectory.FLY_BALL);
  });

  it('should record the first fielder on a single with the bases empty, without a throw step', () => {
    const onBattedBall = jest.fn();
    const onRecordHit = jest.fn();
    render(<PitchInput {...baseProps({ onBattedBall, onRecordHit })} />);

    press(screen.getByText('In play'));
    press(screen.getByText('1B'));
    placeAtShortAndContinue();
    press(screen.getByText('Ground ball'));

    expect(screen.queryByTestId('play-record')).toBeNull();
    expect(onBattedBall).toHaveBeenCalledWith(expect.objectContaining({ fieldingSequence: [6] }));
    expect(onRecordHit).toHaveBeenCalledWith(HitType.SINGLE, HitTrajectory.GROUND_BALL);
  });

  it('should record no batted-ball fields when the scorer skips', () => {
    const onBattedBall = jest.fn();
    render(<PitchInput {...baseProps({ onBattedBall })} />);

    press(screen.getByText('In play'));
    press(screen.getByText('1B'));
    press(screen.getByText('Skip'));
    press(screen.getByText('Line drive'));

    expect(onBattedBall).toHaveBeenCalledWith({});
  });

  it('should never open the field for a hit batsman', () => {
    const onBattedBall = jest.fn();
    const onRecordPitch = jest.fn();
    render(<PitchInput {...baseProps({ onBattedBall, onRecordPitch })} />);

    press(screen.getByText('In play'));
    press(screen.getByText('Hit by pitch'));

    expect(screen.queryByText('Where did it go?')).toBeNull();
    expect(onRecordPitch).toHaveBeenCalled();
    expect(onBattedBall).not.toHaveBeenCalled();
  });

  it('should pre-select the field pop-up fielder in the error picker', () => {
    render(<PitchInput {...baseProps()} />);

    press(screen.getByText('In play'));
    pressButtonLabeled('Error');
    placeAtShortAndContinue();

    expect(screen.getByTestId('error-position-6').props.accessibilityState).toEqual({ selected: true });
    expect(screen.getByTestId('error-position-5').props.accessibilityState).toEqual({ selected: false });
  });

  it('should open the sheet without a diagram after Skip', () => {
    const onBattedBall = jest.fn();
    const onRecordOut = jest.fn();
    render(<PitchInput {...baseProps({ onBattedBall, onRecordOut })} />);

    press(screen.getByText('In play'));
    pressButtonLabeled('Out');
    press(screen.getByText('Skip'));

    expect(screen.getByText('Out — who made the play?')).toBeTruthy();
    expect(screen.getByTestId('fielder-3')).toBeTruthy();
    press(screen.getByTestId('play-record'));
    expect(onRecordOut).not.toHaveBeenCalled();

    press(screen.getByTestId('out-kind-flyout'));
    press(screen.getByTestId('fielder-8'));
    press(screen.getByTestId('play-record'));
    expect(onBattedBall).toHaveBeenCalledWith({ fieldingSequence: [8] });
    expect(onRecordOut).toHaveBeenCalledWith('flyout');
  });

  it('should enter an out in the sheet when the game does not track hit location', () => {
    const onBattedBall = jest.fn();
    const onRecordOut = jest.fn();
    render(<PitchInput {...baseProps({ trackHitLocation: false, onBattedBall, onRecordOut })} />);

    press(screen.getByText('In play'));
    pressButtonLabeled('Out');
    expect(screen.queryByText('Where did it go?')).toBeNull();
    press(screen.getByTestId('out-kind-groundout'));
    press(screen.getByTestId('fielder-6'));
    press(screen.getByTestId('suggestion-6-3'));

    expect(onBattedBall).toHaveBeenCalledWith({ fieldingSequence: [6, 3] });
    expect(onRecordOut).toHaveBeenCalledWith('groundout');
  });

  it('should ask about a sacrifice after a flyout entered in the pop-up, keeping its sequence', () => {
    const onBattedBall = jest.fn();
    const onRecordSacFlyFromOut = jest.fn();
    render(
      <PitchInput
        {...baseProps({
          onBattedBall,
          onRecordSacFlyFromOut,
          sacEligibilityForTrajectory: () => ({ sacFly: true, sacBunt: false }),
        })}
      />,
    );

    press(screen.getByText('In play'));
    pressButtonLabeled('Out');
    tapField(120, 47); // the centre fielder's spot
    press(screen.getByTestId('suggestion-8'));
    expect(screen.getByText('Flyout — sacrifice?')).toBeTruthy();
    press(screen.getByText('Sacrifice fly'));

    expect(onBattedBall).toHaveBeenCalledWith(expect.objectContaining({ fieldingSequence: [8] }));
    expect(onRecordSacFlyFromOut).toHaveBeenCalledWith('flyout');
  });

  it('should not carry a location from a play abandoned at the out to the next play', () => {
    const onBattedBall = jest.fn();
    render(<PitchInput {...baseProps({ onBattedBall })} />);

    press(screen.getByText('In play'));
    pressButtonLabeled('Out');
    placeAtShort();
    press(screen.getByText('Skip'));
    press(screen.getByText('Cancel'));

    press(screen.getByText('In play'));
    press(screen.getByText('1B'));
    press(screen.getByText('Skip'));
    press(screen.getByText('Line drive'));

    expect(onBattedBall).toHaveBeenCalledTimes(1);
    expect(onBattedBall).toHaveBeenCalledWith({});
  });
});

describe('PitchInput — how was the hit hit?', () => {
  it('should ask how it was hit after the field, not before', () => {
    render(<PitchInput {...baseProps()} />);

    press(screen.getByText('In play'));
    press(screen.getByText('2B'));
    expect(screen.getByText('Where did it go?')).toBeTruthy();
    expect(screen.queryByText('How was it hit?')).toBeNull();

    placeAtShortAndContinue();
    expect(screen.getByText('How was it hit?')).toBeTruthy();
    expect(screen.getByText('Ground ball')).toBeTruthy();
    expect(screen.getByText('Line drive')).toBeTruthy();
    expect(screen.getByText('Fly ball')).toBeTruthy();
  });

  it.each([
    { label: '1B', hitType: HitType.SINGLE },
    { label: '2B', hitType: HitType.DOUBLE },
    { label: '3B', hitType: HitType.TRIPLE },
    { label: 'HR', hitType: HitType.HOME_RUN },
  ])('should record the chosen trajectory on a $label', ({ label, hitType }) => {
    const onRecordHit = jest.fn();
    render(<PitchInput {...baseProps({ onRecordHit })} />);

    press(screen.getByText('In play'));
    press(screen.getByText(label));
    press(screen.getByText('Skip'));
    press(screen.getByText('Line drive'));

    expect(onRecordHit).toHaveBeenCalledTimes(1);
    expect(onRecordHit).toHaveBeenCalledWith(hitType, HitTrajectory.LINE_DRIVE);
  });

  it('should record nothing and drop the location when the scorer cancels', () => {
    const onBattedBall = jest.fn();
    const onRecordHit = jest.fn();
    render(<PitchInput {...baseProps({ onBattedBall, onRecordHit })} />);

    press(screen.getByText('In play'));
    press(screen.getByText('1B'));
    placeAtShortAndContinue();
    press(screen.getByText('Cancel'));

    expect(screen.queryByText('How was it hit?')).toBeNull();
    expect(onRecordHit).not.toHaveBeenCalled();
    expect(onBattedBall).not.toHaveBeenCalled();

    // The next play starts clean: the cancelled hit's location never attaches to it.
    press(screen.getByText('In play'));
    press(screen.getByText('1B'));
    press(screen.getByText('Skip'));
    press(screen.getByText('Fly ball'));
    expect(onBattedBall).toHaveBeenCalledWith({});
    expect(onRecordHit).toHaveBeenCalledWith(HitType.SINGLE, HitTrajectory.FLY_BALL);
  });

  it('should ask before the runner prompt and carry the trajectory to the runner outcomes', () => {
    const onRecordHitWithRunnerOutcomes = jest.fn();
    render(
      <PitchInput
        {...baseProps({ runnersOnBase: [{ base: 1, runnerId: 'r1' }], onRecordHitWithRunnerOutcomes })}
      />,
    );

    press(screen.getByText('In play'));
    press(screen.getByText('1B'));
    press(screen.getByText('Skip'));
    expect(screen.queryByText('Confirm Single')).toBeNull();
    press(screen.getByText('Ground ball'));
    press(screen.getByText('Confirm Single'));

    expect(onRecordHitWithRunnerOutcomes).toHaveBeenCalledWith(
      HitType.SINGLE,
      [{ runnerId: 'r1', fromBase: 1, kind: 'auto' }],
      HitTrajectory.GROUND_BALL,
    );
  });
});

describe('PitchInput hit location — other batted-ball outcome buttons', () => {
  it.each([
    { label: 'Sac Fly', eligibilityKey: 'sacFlyEligible', handlerKey: 'onRecordSacFly', pickRunner: false },
    { label: 'Sac Bunt', eligibilityKey: 'sacBuntEligible', handlerKey: 'onRecordSacBunt', pickRunner: false },
    { label: 'Double Play', eligibilityKey: 'doublePlayEligible', handlerKey: 'onRecordDoublePlay', pickRunner: true },
    { label: 'Triple Play', eligibilityKey: 'triplePlayEligible', handlerKey: 'onRecordTriplePlay', pickRunner: false },
  ])(
    'opens the field for $label, enters the play there, then records',
    ({ label, eligibilityKey, handlerKey, pickRunner }) => {
      const onBattedBall = jest.fn();
      const handler = jest.fn();
      render(
        <PitchInput
          {...baseProps({
            [eligibilityKey]: true,
            [handlerKey]: handler,
            onBattedBall,
            runnersOnBase: [{ base: 1, runnerId: 'r1' }],
          })}
        />,
      );

      press(screen.getByText('In play'));
      press(screen.getByText(label));
      expect(screen.getByText('Where did it go?')).toBeTruthy();

      placeAtShort();
      tapFielder(3);
      press(screen.getByTestId('play-record'));

      if (pickRunner) {
        press(screen.getByText('Runner on 1st retired'));
      }

      expect(handler).toHaveBeenCalled();
      if (pickRunner) {
        expect(handler).toHaveBeenCalledWith({ runnerId: 'r1', base: 1, ballCaught: false });
      }
      expect(onBattedBall).toHaveBeenCalledWith(
        expect.objectContaining({ fieldingSequence: [6, 3] }),
      );
    },
  );

  it('opens the field for Fielder\'s Choice, then the FC runner picker, and records with no throw step', () => {
    const onBattedBall = jest.fn();
    const onRecordFieldersChoice = jest.fn();
    render(
      <PitchInput
        {...baseProps({
          onBattedBall,
          onRecordFieldersChoice,
          runnersOnBase: [{ base: 1, runnerId: 'r1' }],
        })}
      />,
    );

    press(screen.getByText('In play'));
    press(screen.getByText('Fielder\'s Choice'));
    expect(screen.getByText('Where did it go?')).toBeTruthy();

    placeAtShortAndContinue();

    expect(screen.getByText('Fielder\'s Choice')).toBeTruthy();
    press(screen.getByText('Runner on 1st retired'));

    expect(screen.queryByTestId('play-record')).toBeNull();
    expect(onBattedBall).toHaveBeenCalledWith(
      expect.objectContaining({ fieldingSequence: [6] }),
    );
    expect(onRecordFieldersChoice).toHaveBeenCalledWith('r1', 1);
  });

  it('never opens the field and never records a batted ball for Catcher Int.', () => {
    const onBattedBall = jest.fn();
    const onRecordCatcherInterference = jest.fn();
    render(
      <PitchInput {...baseProps({ onBattedBall, onRecordCatcherInterference })} />,
    );

    press(screen.getByText('In play'));
    press(screen.getByText('Catcher Int.'));

    expect(screen.queryByText('Where did it go?')).toBeNull();
    expect(onBattedBall).not.toHaveBeenCalled();
    expect(onRecordCatcherInterference).toHaveBeenCalled();
  });
});

describe('PitchInput double play — ball type and the runner left on 3rd', () => {
  function startDoublePlay(onRecordDoublePlay: jest.Mock, runnersOnBase: { base: 1 | 2 | 3; runnerId: string }[]) {
    render(
      <PitchInput
        {...baseProps({ doublePlayEligible: true, onRecordDoublePlay, runnersOnBase })}
      />,
    );
    press(screen.getByText('In play'));
    press(screen.getByText('Double Play'));
    placeAtShort();
    press(screen.getByTestId('suggestion-6-4-3'));
  }

  it('records a caught ball when the scorer picks Caught in the air', () => {
    const onRecordDoublePlay = jest.fn();
    startDoublePlay(onRecordDoublePlay, [{ base: 1, runnerId: 'r1' }, { base: 2, runnerId: 'r2' }]);

    press(screen.getByTestId('dp-ball-caught'));
    press(screen.getByText('Runner on 1st retired'));

    expect(onRecordDoublePlay).toHaveBeenCalledWith({ runnerId: 'r1', base: 1, ballCaught: true });
  });

  it('asks whether the runner left on 3rd scored, and records Held', () => {
    const onRecordDoublePlay = jest.fn();
    startDoublePlay(onRecordDoublePlay, [
      { base: 1, runnerId: 'r1' },
      { base: 2, runnerId: 'r2' },
      { base: 3, runnerId: 'r3' },
    ]);

    press(screen.getByText('Runner on 1st retired'));
    expect(screen.getByText('Did the runner on 3rd score on the play?')).toBeTruthy();
    press(screen.getByTestId('dp-third-held'));

    expect(onRecordDoublePlay).toHaveBeenCalledWith({
      runnerId: 'r1',
      base: 1,
      ballCaught: false,
      runnerFromThirdScored: false,
    });
  });

  it('records Scored for the runner left on 3rd', () => {
    const onRecordDoublePlay = jest.fn();
    startDoublePlay(onRecordDoublePlay, [{ base: 1, runnerId: 'r1' }, { base: 3, runnerId: 'r3' }]);

    press(screen.getByText('Runner on 1st retired'));
    press(screen.getByTestId('dp-third-scored'));

    expect(onRecordDoublePlay).toHaveBeenCalledWith(
      expect.objectContaining({ runnerId: 'r1', base: 1, runnerFromThirdScored: true }),
    );
  });

  it('does not ask about 3rd when the runner from 3rd was the one put out', () => {
    const onRecordDoublePlay = jest.fn();
    startDoublePlay(onRecordDoublePlay, [{ base: 1, runnerId: 'r1' }, { base: 3, runnerId: 'r3' }]);

    press(screen.getByText('Runner on 3rd retired'));
    expect(screen.queryByText('Did the runner on 3rd score on the play?')).toBeNull();

    expect(onRecordDoublePlay).toHaveBeenCalledWith({ runnerId: 'r3', base: 3, ballCaught: false });
  });
});

describe('PitchInput double play — sequence from the pop-up', () => {
  it('records the suggested 6-4-3 with the runner picked after it', () => {
    const onBattedBall = jest.fn();
    const onRecordDoublePlay = jest.fn();
    render(
      <PitchInput
        {...baseProps({ doublePlayEligible: true, onBattedBall, onRecordDoublePlay, runnersOnBase: [{ base: 1, runnerId: 'r1' }] })}
      />,
    );
    press(screen.getByText('In play'));
    press(screen.getByText('Double Play'));
    placeAtShort();
    press(screen.getByTestId('suggestion-6-4-3'));
    press(screen.getByText('Runner on 1st retired'));

    expect(onBattedBall).toHaveBeenCalledWith(expect.objectContaining({ fieldingSequence: [6, 4, 3] }));
    expect(onRecordDoublePlay).toHaveBeenCalledWith({ runnerId: 'r1', base: 1, ballCaught: false });
  });
});

describe('PitchInput — hard hit ball?', () => {
  const ROW = 'Hard hit ball?';
  const RUNNER_ON_FIRST = [{ base: 1 as const, runnerId: 'r1' }];

  function setup(overrides: Record<string, unknown> = {}) {
    const onBattedBall = jest.fn();
    render(<PitchInput {...baseProps({ onBattedBall, ...overrides })} />);
    return onBattedBall;
  }

  function start(label: string) {
    press(screen.getByText('In play'));
    pressButtonLabeled(label);
  }

  function answer(label: 'yes' | 'no') {
    press(screen.getByTestId(`hard-hit-${label}`));
  }

  it('should ask on "How was it hit?" for a hit, not on the field pop-up', () => {
    const onBattedBall = setup();
    start('1B');
    expect(screen.queryByText(ROW)).toBeNull();
    press(screen.getByText('Skip'));
    expect(screen.getByText('How was it hit?')).toBeTruthy();
    expect(screen.getByText(ROW)).toBeTruthy();
    answer('yes');
    expect(screen.getByTestId('hard-hit-yes').props.accessibilityState).toEqual({ selected: true });
    press(screen.getByText('Ground ball'));
    expect(onBattedBall).toHaveBeenCalledWith({ hardHit: true });
  });

  it('should record nothing once the answer is tapped off', () => {
    const onBattedBall = setup();
    start('1B');
    press(screen.getByText('Skip'));
    answer('yes');
    answer('yes');
    press(screen.getByText('Ground ball'));
    expect(onBattedBall).toHaveBeenCalledWith({});
    expect(onBattedBall.mock.lastCall[0]).not.toHaveProperty('hardHit');
  });

  it('should record No beside the location of a hit', () => {
    const onBattedBall = setup();
    start('1B');
    placeAtShortAndContinue();
    answer('no');
    press(screen.getByText('Line drive'));
    expect(onBattedBall).toHaveBeenCalledWith(expect.objectContaining({ hardHit: false, fieldingSequence: [6] }));
  });

  it('should never ask on a home run', () => {
    setup();
    start('HR');
    expect(screen.queryByText(ROW)).toBeNull();
    press(screen.getByText('Skip'));
    expect(screen.getByText('How was it hit?')).toBeTruthy();
    expect(screen.queryByText(ROW)).toBeNull();
  });

  it('should keep the answer through the runner prompt', () => {
    const onBattedBall = setup({ runnersOnBase: RUNNER_ON_FIRST, onRecordHitWithRunnerOutcomes: jest.fn() });
    start('1B');
    press(screen.getByText('Skip'));
    answer('yes');
    press(screen.getByText('Ground ball'));
    press(screen.getByText('Confirm Single'));
    expect(onBattedBall).toHaveBeenCalledWith(expect.objectContaining({ hardHit: true }));
  });

  it('should drop the answer of a hit cancelled at the runner prompt', () => {
    const onBattedBall = setup({ runnersOnBase: RUNNER_ON_FIRST, onRecordHitWithRunnerOutcomes: jest.fn() });
    start('1B');
    press(screen.getByText('Skip'));
    answer('yes');
    press(screen.getByText('Ground ball'));
    press(screen.getByText('Cancel'));
    expect(onBattedBall).not.toHaveBeenCalled();

    start('1B');
    press(screen.getByText('Skip'));
    press(screen.getByText('Ground ball'));
    press(screen.getByText('Confirm Single'));
    expect(onBattedBall).toHaveBeenCalledTimes(1);
    expect(onBattedBall.mock.lastCall[0]).not.toHaveProperty('hardHit');
  });

  it('should drop the answer of a hit cancelled at "How was it hit?"', () => {
    const onBattedBall = setup();
    start('1B');
    press(screen.getByText('Skip'));
    answer('yes');
    press(screen.getByText('Cancel'));

    start('Error');
    press(screen.getByText('Skip'));
    press(screen.getByTestId('error-position-6'));
    expect(onBattedBall).toHaveBeenCalledTimes(1);
    expect(onBattedBall.mock.lastCall[0]).not.toHaveProperty('hardHit');
  });

  it('should keep an answer given on the field pop-up of an error after Skip', () => {
    const onBattedBall = setup();
    start('Error');
    answer('yes');
    press(screen.getByText('Skip'));
    press(screen.getByTestId('error-position-6'));
    expect(onBattedBall).toHaveBeenCalledWith({ hardHit: true });
  });

  it('should record the answer on a fielder\'s choice', () => {
    const onBattedBall = setup({ runnersOnBase: RUNNER_ON_FIRST });
    start('Fielder\'s Choice');
    answer('no');
    placeAtShortAndContinue();
    press(screen.getByText('Runner on 1st retired'));
    expect(onBattedBall).toHaveBeenCalledWith(expect.objectContaining({ hardHit: false, fieldingSequence: [6] }));
  });

  it('should record an answer given before the ball is placed on an out', () => {
    const onBattedBall = setup();
    start('Out');
    answer('no');
    placeAtShort();
    press(screen.getByTestId('suggestion-6-3'));
    expect(onBattedBall).toHaveBeenCalledWith(expect.objectContaining({ hardHit: false, fieldingSequence: [6, 3] }));
  });

  it('should carry the answer of an out from the pop-up into the sheet after Skip', () => {
    const onBattedBall = setup();
    start('Out');
    answer('yes');
    press(screen.getByText('Skip'));
    expect(screen.getByTestId('hard-hit-yes').props.accessibilityState).toEqual({ selected: true });
    press(screen.getByTestId('out-kind-groundout'));
    press(screen.getByTestId('play-record'));
    expect(onBattedBall).toHaveBeenCalledWith(expect.objectContaining({ hardHit: true }));
  });

  it('should keep the answer of a sac fly through its runner prompt', () => {
    const onBattedBall = setup({
      sacFlyEligible: true,
      runnersOnBase: [{ base: 3, runnerId: 'r3' }],
      onRecordSacrificeWithRunnerOutcomes: jest.fn(),
    });
    start('Sac Fly');
    answer('yes');
    press(screen.getByText('Skip'));
    press(screen.getByTestId('play-record'));
    press(screen.getByText('Confirm Sac Fly'));
    expect(onBattedBall).toHaveBeenCalledWith(expect.objectContaining({ hardHit: true }));
  });

  it('should record the answer on a double play', () => {
    const onBattedBall = setup({ doublePlayEligible: true, runnersOnBase: RUNNER_ON_FIRST });
    start('Double Play');
    answer('yes');
    placeAtShort();
    press(screen.getByTestId('suggestion-6-4-3'));
    press(screen.getByText('Runner on 1st retired'));
    expect(onBattedBall).toHaveBeenCalledWith(expect.objectContaining({ hardHit: true, fieldingSequence: [6, 4, 3] }));
  });

  it('should never ask on a sac bunt', () => {
    setup({ sacBuntEligible: true });
    start('Sac Bunt');
    expect(screen.getByText('Where did it go?')).toBeTruthy();
    expect(screen.queryByText(ROW)).toBeNull();
    press(screen.getByText('Skip'));
    expect(screen.getByText('Sac bunt — who made the play?')).toBeTruthy();
    expect(screen.queryByText(ROW)).toBeNull();
  });

  it('should not ask on the putout sheet of a runner thrown out on the hit', () => {
    const onBattedBall = setup({ runnersOnBase: RUNNER_ON_FIRST, onRecordHitWithRunnerOutcomes: jest.fn() });
    start('1B');
    press(screen.getByText('Skip'));
    answer('yes');
    press(screen.getByText('Ground ball'));
    press(screen.getByText('Thrown out'));
    press(screen.getByText('Confirm Single'));
    expect(screen.getByText('Runner on 1st thrown out — who made the play?')).toBeTruthy();
    expect(screen.queryByText(ROW)).toBeNull();
    press(screen.getByTestId('play-record'));
    expect(onBattedBall).toHaveBeenCalledWith({ hardHit: true });
  });

  it('should not carry an answer to the next play', () => {
    const onBattedBall = setup();
    start('1B');
    press(screen.getByText('Skip'));
    answer('yes');
    press(screen.getByText('Ground ball'));
    start('1B');
    press(screen.getByText('Skip'));
    expect(screen.getByTestId('hard-hit-yes').props.accessibilityState).toEqual({ selected: false });
    press(screen.getByText('Ground ball'));
    expect(onBattedBall).toHaveBeenCalledTimes(2);
    expect(onBattedBall.mock.calls[0][0]).toEqual({ hardHit: true });
    expect(onBattedBall.mock.calls[1][0]).not.toHaveProperty('hardHit');
  });

  it('should ask in the sheet for an out and beside the trajectory for a hit with hit location off', () => {
    const onBattedBall = setup({ trackHitLocation: false });
    start('Out');
    expect(screen.getByText('Out — who made the play?')).toBeTruthy();
    expect(screen.getByText(ROW)).toBeTruthy();
    answer('no');
    press(screen.getByTestId('out-kind-groundout'));
    press(screen.getByTestId('play-record'));
    expect(onBattedBall).toHaveBeenLastCalledWith({ hardHit: false });

    start('1B');
    expect(screen.getByText('How was it hit?')).toBeTruthy();
    expect(screen.getByText(ROW)).toBeTruthy();
    answer('yes');
    press(screen.getByText('Fly ball'));
    expect(onBattedBall).toHaveBeenLastCalledWith({ hardHit: true });
  });
});
