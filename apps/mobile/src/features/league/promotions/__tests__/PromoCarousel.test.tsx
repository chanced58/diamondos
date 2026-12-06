import { AccessibilityInfo, Text } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { PromoCarousel } from '../PromoCarousel';

const ITEMS = ['One', 'Two', 'Three'];
const renderItem = (index: number) => <Text>{ITEMS[index]}</Text>;
const selectedDot = () =>
  screen.getAllByLabelText(/^Show item \d of 3$/).findIndex((dot) => dot.props.accessibilityState?.selected === true);

let reduceMotion = false;

beforeEach(() => {
  jest.useFakeTimers();
  reduceMotion = false;
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockImplementation(() => Promise.resolve(reduceMotion));
  jest.spyOn(AccessibilityInfo, 'addEventListener').mockReturnValue({ remove: jest.fn() } as never);
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

async function flushReduceMotion() {
  await act(async () => {
    await Promise.resolve();
  });
}

describe('PromoCarousel', () => {
  it('should advance after six seconds', async () => {
    render(<PromoCarousel label="Sponsors" count={3} renderItem={renderItem} />);
    await flushReduceMotion();
    expect(selectedDot()).toBe(0);
    act(() => jest.advanceTimersByTime(5999));
    expect(selectedDot()).toBe(0);
    act(() => jest.advanceTimersByTime(1));
    expect(selectedDot()).toBe(1);
  });

  it('should not auto-advance with reduce motion on', async () => {
    reduceMotion = true;
    render(<PromoCarousel label="Sponsors" count={3} renderItem={renderItem} />);
    await flushReduceMotion();
    act(() => jest.advanceTimersByTime(20000));
    expect(selectedDot()).toBe(0);
    fireEvent.press(screen.getByLabelText('Show item 3 of 3'));
    expect(selectedDot()).toBe(2);
  });

  it('should pause while touched', async () => {
    render(<PromoCarousel label="Sponsors" count={3} renderItem={renderItem} />);
    await flushReduceMotion();
    fireEvent(screen.getByLabelText('Sponsors'), 'touchStart');
    act(() => jest.advanceTimersByTime(20000));
    expect(selectedDot()).toBe(0);
    fireEvent(screen.getByLabelText('Sponsors'), 'touchEnd');
    act(() => jest.advanceTimersByTime(6000));
    expect(selectedDot()).toBe(1);
  });

  it('should start again after a touch the page scroll took over', async () => {
    render(<PromoCarousel label="Sponsors" count={3} renderItem={renderItem} />);
    await flushReduceMotion();
    fireEvent(screen.getByLabelText('Sponsors'), 'touchStart');
    fireEvent(screen.getByLabelText('Sponsors'), 'touchCancel');
    act(() => jest.advanceTimersByTime(6000));
    expect(selectedDot()).toBe(1);
  });

  it('should keep a valid item selected when the list shrinks', async () => {
    const { rerender } = render(<PromoCarousel label="Sponsors" count={3} renderItem={renderItem} />);
    await flushReduceMotion();
    fireEvent.press(screen.getByLabelText('Show item 3 of 3'));
    rerender(<PromoCarousel label="Sponsors" count={2} renderItem={renderItem} />);
    const dots = screen.getAllByLabelText(/^Show item \d of 2$/);
    expect(dots.findIndex((dot) => dot.props.accessibilityState?.selected === true)).toBe(1);
  });

  it('should show one item without dots', async () => {
    render(<PromoCarousel label="Sponsors" count={1} renderItem={renderItem} />);
    await flushReduceMotion();
    expect(screen.getByText('One')).toBeTruthy();
    expect(screen.queryAllByLabelText(/^Show item/)).toHaveLength(0);
  });
});
