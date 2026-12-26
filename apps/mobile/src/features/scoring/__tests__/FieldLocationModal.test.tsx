import type { ComponentProps } from 'react';
import { StyleSheet } from 'react-native';
import { render, fireEvent, screen, act, within } from '@testing-library/react-native';
import { FIELDER_SPRAY_POSITIONS, fielderMarkerPoints } from '@baseball/shared';
import { FieldDiagram } from '../FieldDiagram';
import { FieldLocationModal } from '../FieldLocationModal';

// The SVG drawing is decoration here; the behaviour under test is the touch
// layer and the fielder markers, which are ordinary React Native views.
jest.mock('react-native-svg', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  const Stub = ({ testID, children }: { testID?: string; children?: import('react').ReactNode }) =>
    React.createElement(View, { testID }, children);
  return { __esModule: true, default: Stub, Rect: Stub, Path: Stub, Circle: Stub, Polygon: Stub, Line: Stub };
});

/**
 * Real RN `TouchableOpacity` starts a 250ms `Animated.timing` fade whenever
 * its `disabled` prop flips (see `componentDidUpdate` in TouchableOpacity) —
 * exactly what happens to the modal's Next button the instant a location is
 * placed. That animation runs on real timers via the rAF-over-setTimeout
 * polyfill in RN's jest setup, so left unflushed it keeps ticking past the
 * end of the synchronous test body and updates state outside of `act()`.
 * Fake timers plus a flush after every press keep each animation's frames
 * inside `act()`, so it settles before the test (and the suite) moves on.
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

/** Lays the diagram out, at the drawing's own 240×200 size unless told otherwise. */
function layOut(width = 240, height = 200) {
  fireEvent(screen.getByTestId('field-diagram-frame'), 'layout', {
    nativeEvent: { layout: { width, height } },
  });
}

/** Lays the diagram out, then taps a point in it. */
function tapField(x: number, y: number) {
  layOut();
  press(screen.getByTestId('field-diagram'), { nativeEvent: { locationX: x, locationY: y } });
}

const marker = (position: number) => screen.getByTestId(`fielder-marker-${position}`);

/** Where on the screen every touch below starts; only the movement matters. */
const TOUCH_START = { pageX: 500, pageY: 300 };

type TouchStep = 'responderGrant' | 'responderMove' | 'responderRelease' | 'responderTerminate';

/** One step of a touch on a circle, `dx`, `dy` from where the finger went down. */
function touch(position: number, step: TouchStep, dx = 0, dy = 0) {
  fireEvent(marker(position), step, {
    nativeEvent: { pageX: TOUCH_START.pageX + dx, pageY: TOUCH_START.pageY + dy },
  });
}

function dragFielder(position: number, dx: number, dy: number) {
  touch(position, 'responderGrant');
  touch(position, 'responderMove', dx, dy);
  touch(position, 'responderRelease', dx, dy);
}

/** A touch with no movement. */
function tapFielder(position: number) {
  touch(position, 'responderGrant');
  touch(position, 'responderRelease');
}

const markerStyle = (position: number) => StyleSheet.flatten(marker(position).props.style);

// iOS sends a double-tap as accessibilityTap, Android as the activate action.
const SCREEN_READER_TAPS: [string, unknown][] = [
  ['accessibilityTap', undefined],
  ['accessibilityAction', { nativeEvent: { actionName: 'activate' } }],
];

/** The centre of a circle as drawn on the 240×200 layout. */
function markerCenter(position: number) {
  const { left, top, width, height } = markerStyle(position);
  return { x: left + width / 2, y: top + height / 2 };
}

/** The shortstop's own spot is (96, 92) in the drawing. */
const SHORTSTOP_SPOT = { x: expect.closeTo(96, 6), y: expect.closeTo(92, 6) };

type DiagramPlay = Pick<
  ComponentProps<typeof FieldDiagram>,
  'location' | 'firstFielder' | 'playFielders' | 'showFielders'
>;

function renderDiagram(overrides: Partial<DiagramPlay> = {}) {
  const props = {
    location: null,
    firstFielder: null,
    playFielders: [],
    onPlaceBall: jest.fn(),
    onDropFielder: jest.fn(),
    onPressFielder: jest.fn(),
    onDragActiveChange: jest.fn(),
    ...overrides,
  };
  render(<FieldDiagram {...props} />);
  return props;
}

describe('FieldDiagram', () => {
  it('should turn a tap into spray coordinates, scaled from the rendered size', () => {
    const { onPlaceBall } = renderDiagram();
    layOut(480, 400);
    // (240, 70) at double size is (120, 35) in the drawing: the deep centre wall.
    press(screen.getByTestId('field-diagram'), { nativeEvent: { locationX: 240, locationY: 70 } });
    expect(onPlaceBall).toHaveBeenCalledWith({ sprayX: 0.5, sprayY: 1 });
  });

  it('should ignore a tap that lands before the diagram has been measured', () => {
    const { onPlaceBall } = renderDiagram();
    press(screen.getByTestId('field-diagram'), { nativeEvent: { locationX: 120, locationY: 35 } });
    expect(onPlaceBall).not.toHaveBeenCalled();
  });

  it('should report a tapped fielder marker without placing the ball', () => {
    const { onPlaceBall, onPressFielder } = renderDiagram();
    layOut();
    tapFielder(6);
    expect(onPressFielder).toHaveBeenCalledWith(6);
    expect(onPlaceBall).not.toHaveBeenCalled();
  });
});

describe('FieldDiagram dragging', () => {
  it('should report the spot a fielder is dropped on', () => {
    const { onDropFielder, onPressFielder, onPlaceBall } = renderDiagram();
    layOut();
    dragFielder(6, -20, 10);
    // (76, 102) in the drawing.
    expect(onDropFielder).toHaveBeenCalledTimes(1);
    expect(onDropFielder).toHaveBeenCalledWith(6, {
      sprayX: expect.closeTo(-44 / 150 + 0.5, 6),
      sprayY: expect.closeTo(83 / 150, 6),
    });
    expect(onPressFielder).not.toHaveBeenCalled();
    expect(onPlaceBall).not.toHaveBeenCalled();
  });

  it('should count the same finger movement half on a field drawn twice the size', () => {
    const { onDropFielder } = renderDiagram();
    layOut(480, 400);
    dragFielder(6, -20, 10);
    // (86, 97) in the drawing.
    expect(onDropFielder).toHaveBeenCalledWith(6, {
      sprayX: expect.closeTo(-34 / 150 + 0.5, 6),
      sprayY: expect.closeTo(88 / 150, 6),
    });
  });

  it('should move the held circle with the finger, larger and above the others', () => {
    renderDiagram();
    layOut();
    touch(6, 'responderGrant');
    touch(6, 'responderMove', -20, 10);
    expect(markerCenter(6)).toEqual({ x: expect.closeTo(76, 6), y: expect.closeTo(102, 6) });
    expect(markerStyle(6).transform).toEqual([{ scale: 1.25 }]);
    expect(markerStyle(6).zIndex).toBeGreaterThan(markerStyle(5).zIndex ?? 0);
    touch(6, 'responderRelease', -20, 10);
    expect(markerStyle(6).transform).toEqual([{ scale: 1 }]);
  });

  it('should take a 5pt movement for a tap', () => {
    const { onDropFielder, onPressFielder } = renderDiagram();
    layOut();
    dragFielder(6, 3, 4);
    expect(onPressFielder).toHaveBeenCalledTimes(1);
    expect(onPressFielder).toHaveBeenCalledWith(6);
    expect(onDropFielder).not.toHaveBeenCalled();
  });

  it('should take 8pt for a drag', () => {
    const { onDropFielder, onPressFielder } = renderDiagram();
    layOut();
    dragFielder(6, 8, 0);
    expect(onDropFielder).toHaveBeenCalledTimes(1);
    expect(onPressFielder).not.toHaveBeenCalled();
  });

  it('should take a circle moved out and back for a drop, not a tap', () => {
    const { onDropFielder, onPressFielder } = renderDiagram();
    layOut();
    touch(6, 'responderGrant');
    touch(6, 'responderMove', 40, 0);
    touch(6, 'responderMove', 0, 0);
    touch(6, 'responderRelease');
    expect(onDropFielder).toHaveBeenCalledWith(6, {
      sprayX: expect.closeTo(0.34, 6),
      sprayY: expect.closeTo(0.62, 6),
    });
    expect(onPressFielder).not.toHaveBeenCalled();
  });

  it('should put the circle back when it is dropped outside the drawing', () => {
    const { onDropFielder, onPressFielder } = renderDiagram();
    layOut();
    dragFielder(6, -150, 0);
    expect(onDropFielder).not.toHaveBeenCalled();
    expect(onPressFielder).not.toHaveBeenCalled();
    expect(markerCenter(6)).toEqual(SHORTSTOP_SPOT);
  });

  it('should put the circle back when the touch is taken away', () => {
    const { onDropFielder, onPressFielder } = renderDiagram();
    layOut();
    touch(6, 'responderGrant');
    touch(6, 'responderMove', -20, 10);
    touch(6, 'responderTerminate', -20, 10);
    expect(onDropFielder).not.toHaveBeenCalled();
    expect(onPressFielder).not.toHaveBeenCalled();
    expect(markerCenter(6)).toEqual(SHORTSTOP_SPOT);
  });

  it('should follow only the finger that took hold of the circle', () => {
    const { onDropFielder } = renderDiagram();
    layOut();
    const at = (identifier: number, dx: number, dy: number) => ({
      identifier,
      pageX: TOUCH_START.pageX + dx,
      pageY: TOUCH_START.pageY + dy,
    });
    fireEvent(marker(6), 'responderGrant', { nativeEvent: at(1, 0, 0) });
    fireEvent(marker(6), 'responderMove', { nativeEvent: at(2, 90, 90) });
    expect(markerCenter(6)).toEqual(SHORTSTOP_SPOT);
    // Both fingers moved: the event carries the other one, the list has ours.
    fireEvent(marker(6), 'responderMove', {
      nativeEvent: { ...at(2, 95, 90), changedTouches: [at(2, 95, 90), at(1, -20, 10)] },
    });
    fireEvent(marker(6), 'responderRelease', { nativeEvent: at(2, 95, 90) });
    expect(onDropFielder).toHaveBeenCalledWith(6, {
      sprayX: expect.closeTo(-44 / 150 + 0.5, 6),
      sprayY: expect.closeTo(83 / 150, 6),
    });
  });

  it('should keep the touch from the scrolling sheet', () => {
    renderDiagram();
    layOut();
    expect(marker(6).props.onStartShouldSetResponder()).toBe(true);
    // True also blocks the native scroll view on Android.
    let blocksNative: unknown;
    act(() => {
      blocksNative = marker(6).props.onResponderGrant({ nativeEvent: TOUCH_START });
    });
    expect(blocksNative).toBe(true);
    expect(marker(6).props.onResponderTerminationRequest()).toBe(false);
  });

  it('should say when a circle is held and let go', () => {
    const { onDragActiveChange } = renderDiagram();
    layOut();
    touch(6, 'responderGrant');
    expect(onDragActiveChange.mock.calls).toEqual([[true]]);
    touch(6, 'responderRelease');
    expect(onDragActiveChange.mock.calls).toEqual([[true], [false]]);
  });

  it('should let go when a held circle goes away', () => {
    const { onDragActiveChange } = renderDiagram();
    layOut();
    touch(6, 'responderGrant');
    screen.unmount();
    expect(onDragActiveChange.mock.calls).toEqual([[true], [false]]);
  });

  it('should name each circle by the full position', () => {
    renderDiagram();
    layOut();
    expect(screen.getByRole('button', { name: 'Shortstop' })).toBe(marker(6));
    expect(screen.getByRole('button', { name: 'First Base' })).toBe(marker(3));
    expect(screen.getByText('SS')).toBeTruthy();
  });

  it.each(SCREEN_READER_TAPS)('should press a circle once on a screen reader double-tap (%s)', (event, data) => {
    const { onPressFielder, onDropFielder } = renderDiagram({ location: { sprayX: 0.5, sprayY: 0.5 } });
    layOut();
    expect(marker(6).props.accessibilityActions).toEqual([{ name: 'activate', label: 'Select fielder' }]);
    fireEvent(marker(6), event, data);
    expect(onPressFielder.mock.calls).toEqual([[6]]);
    expect(onDropFielder).not.toHaveBeenCalled();
  });

  it.each(SCREEN_READER_TAPS)('should start the play at the fielder\'s own spot with no ball (%s)', (event, data) => {
    const { onPressFielder, onDropFielder } = renderDiagram();
    layOut();
    fireEvent(marker(6), event, data);
    expect(onDropFielder.mock.calls).toEqual([[6, FIELDER_SPRAY_POSITIONS[6]]]);
    expect(onPressFielder).not.toHaveBeenCalled();
  });

  it('should keep the letters inside the circle at the largest text sizes', () => {
    renderDiagram();
    layOut();
    expect(screen.getByText('SS').props.allowFontScaling).toBe(false);
  });
});

describe('FieldDiagram drawing the play', () => {
  const location = { sprayX: 0.36, sprayY: 0.58 }; // (99, 98) in the drawing

  it('should stand the first fielder at the ball with a red ring and fill the play blue', () => {
    renderDiagram({ location, firstFielder: 5, playFielders: [5, 3] });
    layOut();
    expect(markerCenter(5)).toEqual({ x: expect.closeTo(99, 6), y: expect.closeTo(98, 6) });
    expect(markerStyle(5)).toMatchObject({ backgroundColor: '#1d4ed8', borderColor: '#ef4444', borderWidth: 3 });
    expect(markerStyle(3).backgroundColor).toBe('#1d4ed8');
    expect(markerStyle(3).borderColor).not.toBe('#ef4444');
    expect(markerStyle(4).backgroundColor).not.toBe('#1d4ed8');
    expect([5, 3, 4].map((n) => marker(n).props.accessibilityState.selected)).toEqual([true, true, false]);
    expect(screen.queryByTestId('ball-dot')).toBeNull();
  });

  it('should move the circle under the ball aside, by its size on this screen', () => {
    renderDiagram({ location, firstFielder: 5, playFielders: [5] });
    layOut(480, 400);
    // 40pt on a field twice the size is 20 of its units.
    const moved = fielderMarkerPoints({ x: 99, y: 98 }, 5, 20)[6];
    const { x, y } = markerCenter(6);
    expect({ x: x / 2, y: y / 2 }).toEqual({ x: expect.closeTo(moved.x, 6), y: expect.closeTo(moved.y, 6) });
    expect(moved).not.toEqual({ x: 96, y: 92 });
  });

  it.each([true, false])('should draw the ball itself when nobody fielded it (circles shown: %s)', (showFielders) => {
    renderDiagram({ location, showFielders });
    layOut();
    expect(screen.getByTestId('ball-dot')).toBeTruthy();
  });
});

describe('FieldLocationModal', () => {
  it('should not allow Next before a location is placed', () => {
    const onNext = jest.fn();
    render(<FieldLocationModal visible onNext={onNext} onSkip={jest.fn()} />);
    press(screen.getByText('Next'));
    expect(onNext).not.toHaveBeenCalled();
  });

  it('should pre-select the nearest fielder for the tapped location', () => {
    const onNext = jest.fn();
    render(<FieldLocationModal visible onNext={onNext} onSkip={jest.fn()} />);
    // (99, 98) in the drawing is spray (0.36, 0.58): the shortstop's spot.
    tapField(99, 98);
    press(screen.getByText('Next'));
    expect(onNext).toHaveBeenCalledWith({
      sprayX: expect.closeTo(0.36, 6),
      sprayY: expect.closeTo(0.58, 6),
      firstFielder: 6,
    });
  });

  it('should let the scorer pick a different fielder', () => {
    const onNext = jest.fn();
    render(<FieldLocationModal visible onNext={onNext} onSkip={jest.fn()} />);
    tapField(99, 98);
    tapFielder(4);
    press(screen.getByText('Next'));
    expect(onNext).toHaveBeenCalledWith(expect.objectContaining({ firstFielder: 4 }));
  });

  it('should clear the fielder when the selected marker is tapped again — a ball over the wall', () => {
    const onNext = jest.fn();
    render(<FieldLocationModal visible onNext={onNext} onSkip={jest.fn()} />);
    tapField(120, 10);
    tapFielder(8);
    press(screen.getByText('Next'));
    expect(onNext).toHaveBeenCalledWith({ sprayX: 0.5, sprayY: 1, firstFielder: null });
  });

  it('should skip without a location', () => {
    const onSkip = jest.fn();
    render(<FieldLocationModal visible onNext={jest.fn()} onSkip={onSkip} />);
    press(screen.getByText('Skip'));
    expect(onSkip).toHaveBeenCalledTimes(1);
  });
});

describe('FieldDiagram without fielders', () => {
  it('should render no fielder markers when fielders are not shown', () => {
    renderDiagram({ showFielders: false });
    layOut();
    expect(screen.queryByTestId('fielder-marker-8')).toBeNull();
  });
});

describe('FieldLocationModal for a home run', () => {
  it('should record the location with no fielder and offer no fielder markers', () => {
    const onNext = jest.fn();
    render(<FieldLocationModal visible fielderApplies={false} onNext={onNext} onSkip={jest.fn()} />);
    tapField(120, 10);
    expect(screen.queryByTestId('fielder-marker-8')).toBeNull();
    press(screen.getByText('Next'));
    expect(onNext).toHaveBeenCalledWith({ sprayX: 0.5, sprayY: 1, firstFielder: null });
  });
});

describe('FieldLocationModal for a batted out', () => {
  // (99, 98) is the shortstop's spot; (120, 47) the centre fielder's.
  it('should pre-select the likeliest kind and suggest the play for an out', () => {
    const onRecordPlay = jest.fn();
    render(<FieldLocationModal visible play="out" onRecordPlay={onRecordPlay} onNext={jest.fn()} onSkip={jest.fn()} />);
    tapField(99, 98);
    expect(screen.getByTestId('out-kind-groundout').props.accessibilityState).toMatchObject({ selected: true });
    expect(screen.queryByText('Next')).toBeNull();
    press(screen.getByTestId('suggestion-6-3'));
    expect(onRecordPlay).toHaveBeenCalledWith({
      battedBall: { sprayX: expect.closeTo(0.36, 6), sprayY: expect.closeTo(0.58, 6), firstFielder: 6 },
      sequence: [6, 3],
      outKind: 'groundout',
    });
  });

  it('should restart the sequence when another fielder is dragged to the ball', () => {
    render(<FieldLocationModal visible play="out" onRecordPlay={jest.fn()} onNext={jest.fn()} onSkip={jest.fn()} />);
    tapField(99, 98);
    tapFielder(3);
    expect(screen.getByTestId('play-sequence-readout').props.children).toBe('6-3');
    dragFielder(4, -20, 10);
    expect(screen.getByTestId('play-sequence-readout').props.children).toBe('4');
    expect(screen.getByTestId('suggestion-4-3')).toBeTruthy();
  });

  it('should change suggestions with the kind', () => {
    render(<FieldLocationModal visible play="out" onRecordPlay={jest.fn()} onNext={jest.fn()} onSkip={jest.fn()} />);
    tapField(120, 47);
    expect(screen.getByTestId('out-kind-flyout').props.accessibilityState).toMatchObject({ selected: true });
    press(screen.getByTestId('out-kind-lineout'));
    expect(screen.getByText('L8')).toBeTruthy();
  });

  it('should record a hand-built sequence with Record', () => {
    const onRecordPlay = jest.fn();
    render(<FieldLocationModal visible play="out" onRecordPlay={onRecordPlay} onNext={jest.fn()} onSkip={jest.fn()} />);
    tapField(99, 98);
    tapFielder(4);
    tapFielder(3);
    press(screen.getByTestId('play-record'));
    expect(onRecordPlay).toHaveBeenCalledWith(expect.objectContaining({ sequence: [6, 4, 3], outKind: 'groundout' }));
  });

  it('should show no kind chips for a double play', () => {
    const onRecordPlay = jest.fn();
    render(<FieldLocationModal visible play="double_play" onRecordPlay={onRecordPlay} onNext={jest.fn()} onSkip={jest.fn()} />);
    tapField(99, 98);
    expect(screen.queryByTestId('out-kind-groundout')).toBeNull();
    press(screen.getByTestId('suggestion-6-4-3'));
    expect(onRecordPlay).toHaveBeenCalledWith(expect.objectContaining({ sequence: [6, 4, 3], outKind: null }));
  });

  it('should record two putouts by one fielder on a double play', () => {
    const onRecordPlay = jest.fn();
    render(<FieldLocationModal visible play="double_play" onRecordPlay={onRecordPlay} onNext={jest.fn()} onSkip={jest.fn()} />);
    tapField(99, 98);
    tapFielder(3);
    press(screen.getByTestId('play-repeat'));
    press(screen.getByTestId('play-record'));
    expect(onRecordPlay).toHaveBeenCalledWith(expect.objectContaining({ sequence: [6, 3, 3] }));
  });

  it('should not offer a second putout on a single out', () => {
    render(<FieldLocationModal visible play="out" onRecordPlay={jest.fn()} onNext={jest.fn()} onSkip={jest.fn()} />);
    tapField(99, 98);
    expect(screen.queryByTestId('play-repeat')).toBeNull();
  });

  it('should record once however fast a suggestion is tapped', () => {
    const onRecordPlay = jest.fn();
    render(<FieldLocationModal visible play="out" onRecordPlay={onRecordPlay} onNext={jest.fn()} onSkip={jest.fn()} />);
    tapField(99, 98);
    fireEvent.press(screen.getByTestId('suggestion-6-3'));
    fireEvent.press(screen.getByTestId('suggestion-6-3'));
    press(screen.getByTestId('play-record'));
    expect(onRecordPlay).toHaveBeenCalledTimes(1);
  });

  it('should show nothing to record before the ball is placed', () => {
    render(<FieldLocationModal visible play="out" onRecordPlay={jest.fn()} onNext={jest.fn()} onSkip={jest.fn()} />);
    expect(screen.queryByTestId('play-record')).toBeNull();
    expect(screen.getByText('Skip')).toBeTruthy();
  });
});

describe('FieldLocationModal dragging', () => {
  const readout = () => screen.getByTestId('play-sequence-readout').props.children;
  const scrolls = () => screen.getByTestId('field-location-scroll').props.scrollEnabled;

  function renderModal(props: Partial<ComponentProps<typeof FieldLocationModal>> = {}) {
    const handlers = { onNext: jest.fn(), onRecordPlay: jest.fn(), onSkip: jest.fn() };
    const element = (extra: Partial<ComponentProps<typeof FieldLocationModal>> = {}) => (
      <FieldLocationModal visible {...handlers} {...props} {...extra} />
    );
    render(element());
    layOut();
    return { ...handlers, setVisible: (visible: boolean) => screen.rerender(element({ visible })) };
  }

  it('should take the location and first fielder of a hit from one drag', () => {
    const { onNext } = renderModal();
    dragFielder(6, -20, 10);
    press(screen.getByText('Next'));
    expect(onNext).toHaveBeenCalledWith({
      sprayX: expect.closeTo(-44 / 150 + 0.5, 6),
      sprayY: expect.closeTo(83 / 150, 6),
      firstFielder: 6,
    });
  });

  it('should change the first fielder of a hit with a tap', () => {
    const { onNext } = renderModal();
    dragFielder(6, -20, 10);
    tapFielder(4);
    press(screen.getByText('Next'));
    expect(onNext).toHaveBeenCalledWith(expect.objectContaining({ firstFielder: 4 }));
  });

  it('should clear the first fielder of a hit when he is tapped', () => {
    const { onNext } = renderModal();
    dragFielder(6, -20, 10);
    tapFielder(6);
    press(screen.getByText('Next'));
    expect(onNext).toHaveBeenCalledWith(expect.objectContaining({ firstFielder: null }));
  });

  it('should build the throws of an out by tapping the field', () => {
    const { onRecordPlay } = renderModal({ play: 'out' });
    dragFielder(6, -20, 10);
    tapFielder(4);
    tapFielder(3);
    expect(readout()).toBe('6-4-3');
    press(screen.getByTestId('play-record'));
    expect(onRecordPlay).toHaveBeenCalledWith({
      battedBall: expect.objectContaining({ firstFielder: 6 }),
      sequence: [6, 4, 3],
      outKind: 'groundout',
    });
  });

  it('should throw back to the first fielder, and never remove him with Undo', () => {
    renderModal({ play: 'out' });
    dragFielder(3, -10, 10);
    tapFielder(3);
    expect(readout()).toBe('3');
    tapFielder(6);
    tapFielder(3);
    expect(readout()).toBe('3-6-3');
    press(screen.getByTestId('play-undo'));
    press(screen.getByTestId('play-undo'));
    press(screen.getByTestId('play-undo'));
    expect(readout()).toBe('3');
  });

  it('should undo the last throw, and start over from a new drag', () => {
    renderModal({ play: 'out' });
    dragFielder(6, -20, 10);
    tapFielder(4);
    tapFielder(3);
    press(screen.getByTestId('play-undo'));
    expect(readout()).toBe('6-4');
    dragFielder(5, 10, 10);
    expect(readout()).toBe('5');
  });

  it('should guess the kind of out again from each new spot, but not from a throw', () => {
    renderModal({ play: 'out' });
    const selected = (kind: string) => screen.getByTestId(`out-kind-${kind}`).props.accessibilityState.selected;
    dragFielder(6, -20, 10);
    expect(selected('groundout')).toBe(true);
    dragFielder(8, 0, 10);
    expect(selected('flyout')).toBe(true);
    press(screen.getByTestId('out-kind-lineout'));
    tapFielder(3);
    expect(selected('lineout')).toBe(true);
  });

  it.each([undefined, 'out'] as const)('should ignore a tapped circle before the ball is placed (play: %s)', (play) => {
    const { onNext } = renderModal({ play });
    tapFielder(6);
    expect(marker(6).props.accessibilityState).toEqual({ selected: false });
    expect(screen.queryByTestId('play-record')).toBeNull();
    if (!play) press(screen.getByText('Next'));
    expect(onNext).not.toHaveBeenCalled();
  });

  it('should keep Record beside Skip, outside the scrolling part', () => {
    renderModal({ play: 'out' });
    dragFielder(6, -20, 10);
    tapFielder(3);
    expect(screen.getAllByTestId('play-record')).toHaveLength(1);
    expect(within(screen.getByTestId('field-location-scroll')).queryByTestId('play-record')).toBeNull();
    const footer = within(screen.getByTestId('field-location-footer'));
    expect(footer.getByText('Record — 6-3')).toBeTruthy();
    expect(footer.getByText('Skip')).toBeTruthy();
  });

  it('should start an out from a circle a screen reader activates', () => {
    const { onRecordPlay } = renderModal({ play: 'out' });
    fireEvent(marker(6), 'accessibilityTap');
    expect(readout()).toBe('6');
    press(screen.getByTestId('play-record'));
    expect(onRecordPlay).toHaveBeenCalledWith({
      battedBall: { ...FIELDER_SPRAY_POSITIONS[6], firstFielder: 6 },
      sequence: [6],
      outKind: 'groundout',
    });
  });

  it('should show no numbered fielders for an out', () => {
    renderModal({ play: 'out' });
    dragFielder(6, -20, 10);
    expect(screen.getByTestId('play-record')).toBeTruthy();
    expect(screen.queryByTestId('fielder-3')).toBeNull();
  });

  it('should change nothing once the play is recorded', () => {
    const { onRecordPlay } = renderModal({ play: 'out' });
    dragFielder(6, -20, 10);
    press(screen.getByTestId('play-record'));
    tapFielder(4);
    expect(readout()).toBe('6');
    dragFielder(5, 10, 10);
    tapField(120, 47);
    expect(readout()).toBe('6');
    press(screen.getByTestId('out-kind-popout'));
    expect(screen.getByTestId('out-kind-popout').props.accessibilityState).toMatchObject({ selected: false });
    expect(onRecordPlay).toHaveBeenCalledTimes(1);
  });

  it('should hold the sheet still while a circle is held', () => {
    renderModal();
    expect(scrolls()).toBe(true);
    touch(6, 'responderGrant');
    expect(scrolls()).toBe(false);
    touch(6, 'responderRelease');
    expect(scrolls()).toBe(true);
    touch(6, 'responderGrant');
    touch(6, 'responderTerminate');
    expect(scrolls()).toBe(true);
  });

  it('should scroll again after closing with a circle held', () => {
    const { setVisible } = renderModal();
    touch(6, 'responderGrant');
    setVisible(false);
    setVisible(true);
    expect(scrolls()).toBe(true);
  });

  it('should start empty when it opens again', () => {
    const { setVisible, onNext } = renderModal();
    dragFielder(6, -20, 10);
    setVisible(false);
    setVisible(true);
    layOut();
    expect(markerCenter(6)).toEqual(SHORTSTOP_SPOT);
    press(screen.getByText('Next'));
    expect(onNext).not.toHaveBeenCalled();
  });

  it.each([
    [undefined, 'Tap a fielder to change who touched it first.'],
    ['out', 'Tap a common play, or the fielders in throwing order.'],
  ] as const)('should say what to do before and after the ball is placed (play: %s)', (play, after) => {
    renderModal({ play });
    expect(screen.getByText('Drag a fielder to the ball, or tap where it went.')).toBeTruthy();
    dragFielder(6, -20, 10);
    expect(screen.getByText(after)).toBeTruthy();
  });
});

describe('FieldLocationModal hard hit row', () => {
  const control = () => ({ value: null, onChange: jest.fn() });

  function renderModal(props: Partial<Parameters<typeof FieldLocationModal>[0]> = {}) {
    const hardHit = control();
    const onNext = jest.fn();
    render(
      <FieldLocationModal
        visible
        hardHit={hardHit}
        onRecordPlay={jest.fn()}
        onNext={onNext}
        onSkip={jest.fn()}
        {...props}
      />,
    );
    return { hardHit, onNext };
  }

  const rows = () => screen.queryAllByText('Hard hit ball?');

  it('should ask with no play, before and after the ball is placed', () => {
    const { hardHit, onNext } = renderModal();
    expect(rows()).toHaveLength(1);
    tapField(99, 98);
    expect(rows()).toHaveLength(1);
    press(screen.getByTestId('hard-hit-yes'));
    expect(hardHit.onChange).toHaveBeenCalledWith(true);
    press(screen.getByText('Next'));
    expect(onNext).toHaveBeenCalledTimes(1);
  });

  it.each(['out', 'sac_fly', 'double_play', 'triple_play'] as const)(
    'should show exactly one row for %s, before and after the ball is placed',
    (play) => {
      const { hardHit } = renderModal({ play });
      expect(rows()).toHaveLength(1);
      tapField(99, 98);
      expect(rows()).toHaveLength(1);
      press(screen.getByTestId('hard-hit-no'));
      expect(hardHit.onChange).toHaveBeenCalledWith(false);
    },
  );

  it('should not ask about a home run', () => {
    renderModal({ fielderApplies: false });
    expect(rows()).toHaveLength(0);
    tapField(120, 10);
    expect(rows()).toHaveLength(0);
  });

  it('should not ask about a sacrifice bunt', () => {
    renderModal({ play: 'sac_bunt' });
    expect(rows()).toHaveLength(0);
    tapField(99, 98);
    expect(rows()).toHaveLength(0);
  });

  it('should show no row without the control', () => {
    renderModal({ hardHit: undefined, play: 'out' });
    expect(rows()).toHaveLength(0);
    tapField(99, 98);
    expect(rows()).toHaveLength(0);
  });
});
