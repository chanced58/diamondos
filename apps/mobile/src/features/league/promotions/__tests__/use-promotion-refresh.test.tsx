import { act, renderHook } from '@testing-library/react-native';
import { usePromotionRefresh } from '../use-promotion-refresh';

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date('2027-05-01T12:00:00.000Z'));
});

afterEach(() => {
  jest.useRealTimers();
});

describe('usePromotionRefresh', () => {
  it('should refetch the league home just after an ad starts or ends', () => {
    const refetch = jest.fn();
    renderHook(() => usePromotionRefresh('2027-05-01T12:10:00.000Z', refetch));
    act(() => {
      jest.advanceTimersByTime(10 * 60 * 1000);
    });
    expect(refetch).not.toHaveBeenCalled();
    act(() => {
      jest.advanceTimersByTime(1000);
    });
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it('should do nothing when nothing changes', () => {
    const refetch = jest.fn();
    renderHook(() => usePromotionRefresh(undefined, refetch));
    act(() => {
      jest.advanceTimersByTime(48 * 60 * 60 * 1000);
    });
    expect(refetch).not.toHaveBeenCalled();
  });

  it('should stop waiting once the screen closes', () => {
    const refetch = jest.fn();
    const { unmount } = renderHook(() => usePromotionRefresh('2027-05-01T12:10:00.000Z', refetch));
    unmount();
    act(() => {
      jest.advanceTimersByTime(20 * 60 * 1000);
    });
    expect(refetch).not.toHaveBeenCalled();
  });
});
