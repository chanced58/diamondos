/** @jest-environment jsdom */
import { render } from '@testing-library/react';
import { PromotionRefresh } from '../PromotionRefresh';

const mockRefresh = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mockRefresh }) }));

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date('2027-05-01T12:00:00.000Z'));
  mockRefresh.mockClear();
});

afterEach(() => {
  jest.useRealTimers();
});

describe('PromotionRefresh', () => {
  it('should reload the page just after an ad starts or ends', () => {
    render(<PromotionRefresh changeAt="2027-05-01T12:10:00.000Z" />);
    jest.advanceTimersByTime(10 * 60 * 1000);
    expect(mockRefresh).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1000);
    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });

  it('should do nothing when nothing changes', () => {
    render(<PromotionRefresh changeAt={null} />);
    jest.advanceTimersByTime(48 * 60 * 60 * 1000);
    expect(mockRefresh).not.toHaveBeenCalled();
  });

  it('should stop waiting once it leaves the page', () => {
    const { unmount } = render(<PromotionRefresh changeAt="2027-05-01T12:10:00.000Z" />);
    unmount();
    jest.advanceTimersByTime(20 * 60 * 1000);
    expect(mockRefresh).not.toHaveBeenCalled();
  });
});
