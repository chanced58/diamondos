import { render, fireEvent, screen, act } from '@testing-library/react-native';
import { PitchInput } from '../PitchInput';

jest.mock('react-native-svg', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  /** Renders children only — react-native-svg has no test renderer. */
  const Stub = (props: { children?: import('react').ReactNode }) => React.createElement(View, null, props.children);
  return { __esModule: true, default: Stub, Rect: Stub, Path: Stub, Circle: Stub, Polygon: Stub, Line: Stub };
});

/** RN Modal/TouchableOpacity animations run on timers; settle them inside act(). */
beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  act(() => {
    jest.runOnlyPendingTimers();
  });
  jest.useRealTimers();
});

function press(element: unknown) {
  fireEvent.press(element as never);
  act(() => {
    jest.runOnlyPendingTimers();
  });
}

function noop() {}

const ROSTER = [
  { id: 'starter-1', name: 'Alice Starter', jerseyNumber: 1 },
  { id: 'starter-2', name: 'Bob Starter', jerseyNumber: 2 },
  { id: 'bench-1', name: 'Cara Bench', jerseyNumber: 11 },
  { id: 'bench-2', name: 'Dan Bench', jerseyNumber: 12 },
];

function baseProps(overrides: Record<string, unknown> = {}) {
  return {
    onRecordPitch: noop,
    onRecordHit: noop,
    onRecordOut: noop,
    onRecordStrikeout: noop,
    onRecordError: noop,
    onRecordCatcherInterference: noop,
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
    onRecordPinchHitter: jest.fn(),
    onRecordAddBatter: jest.fn(),
    activeBattingOrderPlayerIds: ['starter-1', 'starter-2'],
    roster: ROSTER,
    onUndoLastEvent: noop,
    runnersOnBase: [] as { base: 1 | 2 | 3; runnerId: string }[],
    sacFlyEligible: false,
    sacBuntEligible: false,
    doublePlayEligible: false,
    triplePlayEligible: false,
    sacEligibilityForTrajectory: () => ({ sacFly: false, sacBunt: false }),
    ...overrides,
  };
}

function openSubPicker(label: 'Pinch Hitter' | 'Add Batter' | 'Pitching Change') {
  press(screen.getByText('Subs'));
  press(screen.getByText(label));
}

describe('PitchInput substitution pickers', () => {
  it('should list only players outside the active order for a pinch hitter', () => {
    const props = baseProps();
    render(<PitchInput {...props} />);
    openSubPicker('Pinch Hitter');

    expect(screen.queryByText(/Alice Starter/)).toBeNull();
    expect(screen.queryByText(/Bob Starter/)).toBeNull();
    press(screen.getByText(/Cara Bench/));
    expect(props.onRecordPinchHitter).toHaveBeenCalledWith('bench-1');
  });

  it('should list only players outside the active order when adding a batter', () => {
    render(<PitchInput {...baseProps()} />);
    openSubPicker('Add Batter');

    expect(screen.queryByText(/Alice Starter/)).toBeNull();
    expect(screen.getByText(/Cara Bench/)).toBeTruthy();
    expect(screen.getByText(/Dan Bench/)).toBeTruthy();
  });

  it('should say everyone is batting when no bench player is left to pinch hit', () => {
    render(
      <PitchInput
        {...baseProps({ activeBattingOrderPlayerIds: ROSTER.map((p) => p.id) })}
      />,
    );
    openSubPicker('Pinch Hitter');

    expect(screen.getByText('Every roster player is already in the order.')).toBeTruthy();
  });

  it('should leave a dropped batter out of the pinch hitter and defensive pickers', () => {
    render(<PitchInput {...baseProps({ droppedBatterIds: ['bench-2'], onRecordDefensiveSub: noop })} />);
    openSubPicker('Pinch Hitter');
    expect(screen.queryByText(/Dan Bench/)).toBeNull();
    expect(screen.getByText(/Cara Bench/)).toBeTruthy();
    press(screen.getByText('Cancel'));

    press(screen.getByText('Subs'));
    press(screen.getByText('Defensive Sub'));
    // The Out section lists everyone; the In section must not offer Dan.
    expect(screen.getAllByText(/Dan Bench/)).toHaveLength(1);
    expect(screen.getAllByText(/Cara Bench/)).toHaveLength(2);
  });

  it('should keep a substituted-out starter off Add Batter but available to pinch hit', () => {
    // Bob was pinch-hit for: out of the active order, still in the batting history.
    const props = baseProps({
      activeBattingOrderPlayerIds: ['starter-1', 'bench-1'],
      lineupExtensionHistoryIds: ['starter-1', 'starter-2'],
    });
    render(<PitchInput {...props} />);
    openSubPicker('Add Batter');
    expect(screen.queryByText(/Bob Starter/)).toBeNull();
    expect(screen.getByText(/Dan Bench/)).toBeTruthy();
    press(screen.getByText('Cancel'));

    openSubPicker('Pinch Hitter');
    expect(screen.getByText(/Bob Starter/)).toBeTruthy();
  });

  it('should keep the whole roster for a pitching change', () => {
    render(<PitchInput {...baseProps()} />);
    openSubPicker('Pitching Change');

    expect(screen.getByText(/Alice Starter/)).toBeTruthy();
    expect(screen.getByText(/Cara Bench/)).toBeTruthy();
  });
});
