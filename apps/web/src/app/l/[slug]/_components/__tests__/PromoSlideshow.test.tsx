/** @jest-environment jsdom */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { PromoSlideshow } from '../PromoSlideshow';

function stubReducedMotion(reduce: boolean) {
  window.matchMedia = jest.fn().mockImplementation((query: string) => ({
    matches: reduce && query === '(prefers-reduced-motion: reduce)',
    media: query,
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
  })) as unknown as typeof window.matchMedia;
}

const slides = ['One', 'Two', 'Three'].map((text) => <p key={text}>{text}</p>);
const shown = () => screen.getAllByRole('group').find((slide) => slide.getAttribute('aria-hidden') !== 'true')?.textContent;

beforeEach(() => {
  jest.useFakeTimers();
  stubReducedMotion(false);
});

afterEach(() => {
  jest.useRealTimers();
});

describe('PromoSlideshow', () => {
  it('should advance every six seconds and wrap', () => {
    render(<PromoSlideshow label="Sponsors" slides={slides} />);
    expect(shown()).toBe('One');
    act(() => jest.advanceTimersByTime(5999));
    expect(shown()).toBe('One');
    act(() => jest.advanceTimersByTime(1));
    expect(shown()).toBe('Two');
    act(() => jest.advanceTimersByTime(6000));
    expect(shown()).toBe('Three');
    act(() => jest.advanceTimersByTime(6000));
    expect(shown()).toBe('One');
  });

  it('should pause while hovered', () => {
    render(<PromoSlideshow label="Sponsors" slides={slides} />);
    const region = screen.getByRole('region', { name: 'Sponsors' });
    fireEvent.mouseEnter(region);
    act(() => jest.advanceTimersByTime(20000));
    expect(shown()).toBe('One');
    fireEvent.mouseLeave(region);
    act(() => jest.advanceTimersByTime(6000));
    expect(shown()).toBe('Two');
  });

  it('should not rotate when the visitor prefers reduced motion', () => {
    stubReducedMotion(true);
    render(<PromoSlideshow label="Sponsors" slides={slides} />);
    act(() => jest.advanceTimersByTime(20000));
    expect(shown()).toBe('One');
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(shown()).toBe('Two');
    fireEvent.click(screen.getByRole('button', { name: 'Show slide 3 of 3' }));
    expect(shown()).toBe('Three');
    fireEvent.click(screen.getByRole('button', { name: 'Previous' }));
    expect(shown()).toBe('Two');
  });

  it('should stay paused after Pause until Play, wherever the pointer goes', () => {
    render(<PromoSlideshow label="Sponsors" slides={slides} />);
    const region = screen.getByRole('region', { name: 'Sponsors' });
    fireEvent.click(screen.getByRole('button', { name: 'Pause slideshow' }));
    fireEvent.mouseLeave(region);
    act(() => jest.advanceTimersByTime(20000));
    expect(shown()).toBe('One');
    fireEvent.click(screen.getByRole('button', { name: 'Play slideshow' }));
    act(() => jest.advanceTimersByTime(6000));
    expect(shown()).toBe('Two');
  });

  it('should show one slide without controls or a timer', () => {
    render(<PromoSlideshow label="Sponsors" slides={[<p key="only">Only</p>]} />);
    expect(screen.getByText('Only')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    expect(jest.getTimerCount()).toBe(0);
  });

  it('should wrap its slide dots so many slides fit a side column or a phone', () => {
    render(<PromoSlideshow label="Sponsors" slides={slides} />);
    const dots = screen.getByRole('button', { name: 'Show slide 1 of 3' }).parentElement!;
    expect(dots.className.split(' ')).toEqual(expect.arrayContaining(['min-w-0', 'flex-wrap']));
    for (const name of ['Previous', 'Next', 'Pause slideshow']) {
      expect(screen.getByRole('button', { name }).className.split(' ')).toContain('shrink-0');
    }
  });

  it('should fill the current dot with the text color, which stands out from the other dots in every theme', () => {
    render(<PromoSlideshow label="Sponsors" slides={slides} />);
    // bg-gray-700 and bg-gray-300 are one color in Dark and Dugout.
    expect(screen.getByRole('button', { name: 'Show slide 1 of 3' }).className).toContain('bg-current text-gray-700');
    expect(screen.getByRole('button', { name: 'Show slide 2 of 3' }).className).toContain('bg-gray-300');
  });
});
