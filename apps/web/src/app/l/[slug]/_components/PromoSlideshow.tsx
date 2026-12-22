'use client';

import { useEffect, useState, type JSX, type ReactNode } from 'react';
import { nextSlideIndex, SLIDESHOW_INTERVAL_MS } from '@baseball/shared';

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';

/** Whether the visitor asks for reduced motion, following changes. */
function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia(REDUCED_MOTION);
    setReduced(query.matches);
    const onChange = (event: MediaQueryListEvent) => setReduced(event.matches);
    query.addEventListener?.('change', onChange);
    return () => query.removeEventListener?.('change', onChange);
  }, []);
  return reduced;
}

/**
 * One slide at a time, moving on every few seconds and wrapping. Pauses while
 * the pointer or focus is inside, and on Pause until Play; never moves by
 * itself for visitors who ask for reduced motion (the buttons still work). Every slide sits in the same
 * grid cell, so the box is as tall as the tallest slide and the page doesn't
 * jump. A single slide shows with no controls. The dots wrap, so many slides
 * still fit a side column or a phone.
 */
export function PromoSlideshow({ label, slides }: { label: string; slides: ReactNode[] }): JSX.Element {
  const [index, setIndex] = useState(0);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  /** Pause / Play: stays paused wherever the pointer or focus goes, until Play. */
  const [playing, setPlaying] = useState(true);
  const reducedMotion = usePrefersReducedMotion();
  const count = slides.length;
  const current = Math.min(index, Math.max(count - 1, 0));

  useEffect(() => {
    if (count <= 1 || !playing || hovered || focused || reducedMotion) return;
    const timer = setTimeout(() => setIndex((i) => nextSlideIndex(i, count, 1)), SLIDESHOW_INTERVAL_MS);
    return () => clearTimeout(timer);
  }, [current, count, playing, hovered, focused, reducedMotion]);

  const control = 'shrink-0 rounded-full border border-gray-300 bg-white px-3 py-1 text-sm text-gray-700 hover:bg-gray-50';

  return (
    <div
      role="region"
      aria-roledescription="carousel"
      aria-label={label}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocused(false);
      }}
    >
      <div className="grid">
        {slides.map((slide, i) => (
          <div
            key={i}
            role="group"
            aria-roledescription="slide"
            aria-label={`${i + 1} of ${count}`}
            aria-hidden={i === current ? undefined : true}
            className={`[grid-area:1/1] ${i === current ? '' : 'invisible'}`}
          >
            {slide}
          </div>
        ))}
      </div>
      {count > 1 ? (
        <div className="mt-3 flex items-center justify-center gap-3">
          <button type="button" className={control} onClick={() => setIndex(nextSlideIndex(current, count, -1))}>
            <span aria-hidden>‹</span>
            <span className="sr-only">Previous</span>
          </button>
          <div className="flex min-w-0 flex-wrap justify-center gap-1.5">
            {slides.map((_, i) => (
              <button
                key={i}
                type="button"
                aria-label={`Show slide ${i + 1} of ${count}`}
                aria-current={i === current ? 'true' : undefined}
                onClick={() => setIndex(i)}
                className={`h-2.5 w-2.5 rounded-full ${i === current ? 'bg-current text-gray-700' : 'bg-gray-300'}`}
              />
            ))}
          </div>
          <button type="button" className={control} onClick={() => setIndex(nextSlideIndex(current, count, 1))}>
            <span aria-hidden>›</span>
            <span className="sr-only">Next</span>
          </button>
          {reducedMotion ? null : (
            <button
              type="button"
              className={control}
              aria-label={playing ? 'Pause slideshow' : 'Play slideshow'}
              onClick={() => setPlaying((value) => !value)}
            >
              {playing ? 'Pause' : 'Play'}
            </button>
          )}
        </div>
      ) : null}
    </div>
  );
}
