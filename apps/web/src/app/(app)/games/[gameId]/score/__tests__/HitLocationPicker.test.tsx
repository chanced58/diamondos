/** @jest-environment jsdom */
import type { ComponentProps } from 'react';
import { createEvent, fireEvent, render, screen } from '@testing-library/react';
import {
  EMPTY_FIELD_PLAY,
  FIELDER_SPRAY_POSITIONS,
  dropFielder,
  fieldPointFromSpray,
  fielderMarkerPoints,
  sprayFromFieldPoint,
  type FieldPlayState,
} from '@baseball/shared';
import { HitLocationPicker } from '../HitLocationPicker';

/** jsdom has no PointerEvent. */
class TestPointerEvent extends MouseEvent {
  readonly pointerId: number;
  constructor(type: string, init: PointerEventInit = {}) {
    super(type, init);
    this.pointerId = init.pointerId ?? 1;
  }
}

// The 240×200 drawing at twice its size, away from the page's corner.
const RECT = { left: 10, top: 20, width: 480, height: 400 };
const LETTERS = ['P', 'C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF'];
const NAMES = [
  'Pitcher', 'Catcher', 'First Base', 'Second Base', 'Third Base',
  'Shortstop', 'Left Field', 'Center Field', 'Right Field',
];
const SHORTSTOP = fielderMarkerPoints(null, null, 28)[6];
const SPOT = sprayFromFieldPoint(80, 60);
const SHORTSTOP_AT_BALL = dropFielder(6, SPOT);

beforeAll(() => {
  Object.defineProperty(window, 'PointerEvent', { value: TestPointerEvent, configurable: true });
  Object.defineProperty(SVGElement.prototype, 'setPointerCapture', { value: jest.fn(), configurable: true });
  jest.spyOn(SVGElement.prototype, 'getBoundingClientRect').mockReturnValue(RECT as DOMRect);
});

/** A point in the drawing, as the mouse reports it. */
function at(x: number, y: number) {
  return { clientX: RECT.left + x * 2, clientY: RECT.top + y * 2 };
}

function setup(props: Partial<ComponentProps<typeof HitLocationPicker>> = {}) {
  const handlers = { onPlaceBall: jest.fn(), onDropFielder: jest.fn(), onPressFielder: jest.fn() };
  const { container } = render(
    <HitLocationPicker
      play={EMPTY_FIELD_PLAY}
      showFielders
      locked={false}
      onClear={null}
      {...handlers}
      {...props}
    />,
  );
  return { ...handlers, field: container.querySelector('svg')! };
}

const fielder = (name: string) => screen.getByRole('button', { name });
const centerOf = (name: string) => fielder(name).getAttribute('transform');

/** Press, move through each point and let go, with the click a browser fires last. */
function drag(target: Element, ...points: Array<{ clientX: number; clientY: number }>) {
  const last = points[points.length - 1];
  fireEvent.pointerDown(target, points[0]);
  for (const point of points.slice(1)) fireEvent.pointerMove(target, point);
  fireEvent.pointerUp(target, last);
  fireEvent.click(target, { ...last, detail: 1 });
}

/** A touch drag: the browser fires no click after it. */
function dragWithoutClick() {
  fireEvent.pointerDown(fielder('Shortstop'), at(SHORTSTOP.x, SHORTSTOP.y));
  fireEvent.pointerMove(fielder('Shortstop'), at(60, 50));
  fireEvent.pointerUp(fielder('Shortstop'), at(60, 50));
}

function expectNothingCalled(handlers: ReturnType<typeof setup>) {
  expect(handlers.onPlaceBall).not.toHaveBeenCalled();
  expect(handlers.onDropFielder).not.toHaveBeenCalled();
  expect(handlers.onPressFielder).not.toHaveBeenCalled();
}

describe('HitLocationPicker', () => {
  it('should show nine fielders named by position', () => {
    setup();
    expect(screen.getAllByRole('button').map((button) => button.getAttribute('aria-label'))).toEqual(NAMES);
    expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual(LETTERS);
  });

  it('should report a drag as a drop where the circle ends up, and not as a tap on the field', () => {
    const handlers = setup();
    // Held off-centre: the circle moves by the pointer's movement.
    drag(fielder('Shortstop'), at(SHORTSTOP.x + 5, SHORTSTOP.y + 5), at(50, 90), at(65, 55));
    expect(handlers.onDropFielder).toHaveBeenCalledTimes(1);
    const [position, point] = handlers.onDropFielder.mock.calls[0];
    const expected = sprayFromFieldPoint(60, 50);
    expect(position).toBe(6);
    expect(point.sprayX).toBeCloseTo(expected.sprayX);
    expect(point.sprayY).toBeCloseTo(expected.sprayY);
    expect(handlers.onPressFielder).not.toHaveBeenCalled();
    expect(handlers.onPlaceBall).not.toHaveBeenCalled();
  });

  it('should count a movement under 8 screen px as a tap', () => {
    const handlers = setup();
    const start = at(SHORTSTOP.x, SHORTSTOP.y);
    drag(fielder('Shortstop'), start, { clientX: start.clientX + 7, clientY: start.clientY });
    expect(handlers.onPressFielder.mock.calls).toEqual([[6]]);
    expect(handlers.onDropFielder).not.toHaveBeenCalled();
    expect(handlers.onPlaceBall).not.toHaveBeenCalled();
  });

  it('should count a drag out and back as a drop', () => {
    const handlers = setup();
    const start = at(SHORTSTOP.x, SHORTSTOP.y);
    drag(fielder('Shortstop'), start, at(60, 50), start);
    expect(handlers.onDropFielder).toHaveBeenCalledTimes(1);
    expect(handlers.onPressFielder).not.toHaveBeenCalled();
  });

  it('should put the circle back when it is dropped outside the drawing', () => {
    const handlers = setup();
    const before = centerOf('Shortstop');
    drag(fielder('Shortstop'), at(SHORTSTOP.x, SHORTSTOP.y), at(-10, 50));
    expectNothingCalled(handlers);
    expect(centerOf('Shortstop')).toBe(before);
  });

  it('should put the circle back when the system takes the pointer', () => {
    const handlers = setup();
    const before = centerOf('Shortstop');
    fireEvent.pointerDown(fielder('Shortstop'), at(SHORTSTOP.x, SHORTSTOP.y));
    fireEvent.pointerMove(fielder('Shortstop'), at(60, 50));
    expect(centerOf('Shortstop')).not.toBe(before);
    fireEvent.pointerCancel(fielder('Shortstop'), at(60, 50));
    fireEvent.pointerUp(fielder('Shortstop'), at(60, 50));
    expectNothingCalled(handlers);
    expect(centerOf('Shortstop')).toBe(before);
  });

  it('should ignore a second pointer while a circle is held', () => {
    const handlers = setup();
    fireEvent.pointerDown(fielder('Shortstop'), { ...at(SHORTSTOP.x, SHORTSTOP.y), pointerId: 1 });
    fireEvent.pointerDown(fielder('Shortstop'), { ...at(70, 70), pointerId: 2 });
    fireEvent.pointerMove(fielder('Shortstop'), { ...at(200, 100), pointerId: 2 });
    fireEvent.pointerUp(fielder('Shortstop'), { ...at(200, 100), pointerId: 2 });
    expectNothingCalled(handlers);
    fireEvent.pointerUp(fielder('Shortstop'), { ...at(SHORTSTOP.x, SHORTSTOP.y), pointerId: 1 });
    expect(handlers.onPressFielder.mock.calls).toEqual([[6]]);
  });

  it('should hold one circle at a time', () => {
    const handlers = setup();
    fireEvent.pointerDown(fielder('Shortstop'), { ...at(SHORTSTOP.x, SHORTSTOP.y), pointerId: 1 });
    fireEvent.pointerDown(fielder('Second Base'), { ...at(144, 92), pointerId: 2 });
    fireEvent.pointerMove(fielder('Second Base'), { ...at(200, 60), pointerId: 2 });
    fireEvent.pointerUp(fielder('Second Base'), { ...at(200, 60), pointerId: 2 });
    expectNothingCalled(handlers);
    fireEvent.pointerMove(fielder('Shortstop'), { ...at(60, 50), pointerId: 1 });
    fireEvent.pointerUp(fielder('Shortstop'), { ...at(60, 50), pointerId: 1 });
    expect(handlers.onDropFielder).toHaveBeenCalledTimes(1);
    expect(handlers.onDropFielder.mock.calls[0][0]).toBe(6);
  });

  it.each(['during', 'after'])(
    'should not place the ball for a finger put down during a hold and lifted %s it',
    (lifted) => {
      const handlers = setup();
      const letGo = () => {
        fireEvent.pointerCancel(fielder('Shortstop'), { ...at(60, 50), pointerId: 1 });
      };
      fireEvent.pointerDown(fielder('Shortstop'), { ...at(SHORTSTOP.x, SHORTSTOP.y), pointerId: 1 });
      fireEvent.pointerDown(handlers.field, { ...at(120, 60), pointerId: 2 });
      if (lifted === 'after') letGo();
      fireEvent.pointerUp(handlers.field, { ...at(120, 60), pointerId: 2 });
      fireEvent.click(handlers.field, { ...at(120, 60), detail: 1 });
      if (lifted === 'during') letGo();
      expectNothingCalled(handlers);
    },
  );

  it('should ignore the right mouse button', () => {
    const handlers = setup();
    fireEvent.pointerDown(fielder('Shortstop'), { ...at(SHORTSTOP.x, SHORTSTOP.y), button: 2 });
    fireEvent.pointerUp(fielder('Shortstop'), { ...at(60, 50), button: 2 });
    expectNothingCalled(handlers);
  });

  it('should place the ball where the empty field is clicked, also after a drag', () => {
    const handlers = setup();
    drag(fielder('Shortstop'), at(SHORTSTOP.x, SHORTSTOP.y), at(60, 50));
    drag(handlers.field, at(120, 60));
    expect(handlers.onPlaceBall.mock.calls).toEqual([[sprayFromFieldPoint(120, 60)]]);
    expect(handlers.onPressFielder).not.toHaveBeenCalled();
  });

  it.each(['Enter', ' '])('should press a fielder with the %j key', (key) => {
    const handlers = setup({ play: SHORTSTOP_AT_BALL });
    fireEvent.keyDown(fielder('Second Base'), { key });
    expect(handlers.onPressFielder.mock.calls).toEqual([[4]]);
    expect(handlers.onPlaceBall).not.toHaveBeenCalled();
  });

  it('should press a fielder clicked by a screen reader, with no pointer', () => {
    const handlers = setup({ play: SHORTSTOP_AT_BALL });
    fireEvent.click(fielder('Second Base'));
    expect(handlers.onPressFielder.mock.calls).toEqual([[4]]);
    expect(handlers.onPlaceBall).not.toHaveBeenCalled();
  });

  it('should press a fielder clicked by a screen reader right after a touch drag that ended without a click', () => {
    const handlers = setup({ play: SHORTSTOP_AT_BALL });
    dragWithoutClick();
    fireEvent.click(fielder('Second Base'));
    expect(handlers.onPressFielder.mock.calls).toEqual([[4]]);
  });

  it('should press a fielder for a screen reader whose clicks look like a mouse, once the drag is over', () => {
    const handlers = setup({ play: SHORTSTOP_AT_BALL });
    dragWithoutClick();
    const click = createEvent.click(fielder('Second Base'), { detail: 1 });
    Object.defineProperty(click, 'timeStamp', { value: click.timeStamp + 5000 });
    fireEvent(fielder('Second Base'), click);
    expect(handlers.onPressFielder.mock.calls).toEqual([[4]]);
  });

  it.each([
    ['Enter', () => fireEvent.keyDown(fielder('Second Base'), { key: 'Enter' })],
    ['Space', () => fireEvent.keyDown(fielder('Second Base'), { key: ' ' })],
    ['a screen reader', () => fireEvent.click(fielder('Second Base'))],
  ])('should start the play at the fielder\'s own spot when he is activated by %s with no ball', (_how, activate) => {
    const handlers = setup();
    activate();
    expect(handlers.onDropFielder.mock.calls).toEqual([[4, FIELDER_SPRAY_POSITIONS[4]]]);
    expect(handlers.onPressFielder).not.toHaveBeenCalled();
    expect(handlers.onPlaceBall).not.toHaveBeenCalled();
  });

  it('should not start a play from an ordinary tap with no ball', () => {
    const handlers = setup();
    drag(fielder('Second Base'), at(144, 92));
    expect(handlers.onPressFielder.mock.calls).toEqual([[4]]);
    expect(handlers.onDropFielder).not.toHaveBeenCalled();
  });

  it('should take no focus from a pointer, and give up the focus a keyboard left', () => {
    setup();
    expect(fireEvent.mouseDown(fielder('Shortstop'))).toBe(false);
    fielder('Second Base').focus();
    expect(document.activeElement).toBe(fielder('Second Base'));
    fireEvent.pointerDown(fielder('Second Base'), at(144, 92));
    expect(document.activeElement).not.toBe(fielder('Second Base'));
  });

  it('should report nothing while locked', () => {
    const handlers = setup({ play: SHORTSTOP_AT_BALL, locked: true });
    drag(fielder('Shortstop'), at(80, 60), at(150, 60));
    drag(fielder('Second Base'), at(140, 90));
    fireEvent.keyDown(fielder('Second Base'), { key: 'Enter' });
    fireEvent.click(fielder('Second Base'));
    drag(handlers.field, at(120, 60));
    expectNothingCalled(handlers);
  });

  it('should drop a held circle when the field locks or the fielders go away', () => {
    const onDropFielder = jest.fn();
    const props = { onPlaceBall: jest.fn(), onDropFielder, onPressFielder: jest.fn(), onClear: null };
    const picker = (locked: boolean, showFielders: boolean) => (
      <HitLocationPicker play={EMPTY_FIELD_PLAY} showFielders={showFielders} locked={locked} {...props} />
    );
    const { container, rerender } = render(picker(false, true));
    const copies = () => container.querySelectorAll('g[aria-hidden]').length;

    fireEvent.pointerDown(fielder('Shortstop'), at(SHORTSTOP.x, SHORTSTOP.y));
    expect(copies()).toBe(1);
    rerender(picker(true, true));
    expect(copies()).toBe(0);
    fireEvent.pointerMove(fielder('Shortstop'), at(60, 50));
    fireEvent.pointerUp(fielder('Shortstop'), at(60, 50));
    expect(onDropFielder).not.toHaveBeenCalled();

    rerender(picker(false, true));
    fireEvent.pointerDown(fielder('Shortstop'), at(SHORTSTOP.x, SHORTSTOP.y));
    expect(copies()).toBe(1);
    rerender(picker(false, false));
    rerender(picker(false, true));
    expect(copies()).toBe(0);
  });

  it('should show no fielders on a home run, and still take the location', () => {
    const handlers = setup({ showFielders: false });
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    drag(handlers.field, at(120, 40));
    expect(handlers.onPlaceBall).toHaveBeenCalledTimes(1);
  });

  it('should stand the first fielder at the ball and mark everyone in the play', () => {
    const play: FieldPlayState = { ...SHORTSTOP_AT_BALL, sequence: [6, 4] };
    setup({ play });
    const ball = fieldPointFromSpray(SPOT.sprayX, SPOT.sprayY);
    expect(centerOf('Shortstop')).toBe(`translate(${ball.x} ${ball.y})`);
    const pressed = screen.getAllByRole('button', { pressed: true });
    expect(pressed.map((button) => button.getAttribute('aria-label'))).toEqual(['Second Base', 'Shortstop']);
  });

  it('should keep the first fielder marked when the sequence was skipped', () => {
    setup({ play: { ...SHORTSTOP_AT_BALL, sequence: [] } });
    expect(fielder('Shortstop').getAttribute('aria-pressed')).toBe('true');
  });

  it('should draw the ball only when no fielder stands on it', () => {
    setup({ play: SHORTSTOP_AT_BALL });
    expect(screen.queryByTestId('ball-dot')).toBeNull();
  });

  it.each([
    ['nobody fielded it', { play: { ...SHORTSTOP_AT_BALL, firstFielder: null, sequence: [] } }],
    ['the fielders are hidden', { play: SHORTSTOP_AT_BALL, showFielders: false }],
  ])('should draw the ball when %s', (_reason, props) => {
    setup(props);
    expect(screen.getByTestId('ball-dot')).toBeTruthy();
  });

  it('should offer Clear only with a location and a handler for it', () => {
    const onClear = jest.fn();
    const { rerender } = render(<Picker play={EMPTY_FIELD_PLAY} onClear={onClear} />);
    expect(screen.queryByRole('button', { name: 'Clear' })).toBeNull();
    rerender(<Picker play={SHORTSTOP_AT_BALL} onClear={null} />);
    expect(screen.queryByRole('button', { name: 'Clear' })).toBeNull();
    rerender(<Picker play={SHORTSTOP_AT_BALL} onClear={onClear} />);
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(onClear).toHaveBeenCalledTimes(1);
  });
});

function Picker({ play, onClear }: { play: FieldPlayState; onClear: (() => void) | null }) {
  return (
    <HitLocationPicker
      play={play}
      showFielders
      locked={false}
      onPlaceBall={jest.fn()}
      onDropFielder={jest.fn()}
      onPressFielder={jest.fn()}
      onClear={onClear}
    />
  );
}
