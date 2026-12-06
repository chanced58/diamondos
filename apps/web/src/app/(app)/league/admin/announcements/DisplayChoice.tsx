'use client';

import type { JSX } from 'react';
import { PROMOTION_DISPLAYS, type PromotionDisplay } from '@baseball/shared';

const LABELS: Record<PromotionDisplay, string> = { hidden: 'Hidden', constant: 'Constant', slideshow: 'Slideshow' };
const HINTS: Record<PromotionDisplay, string> = {
  hidden: 'Not shown on the league page.',
  constant: 'Every current item at once.',
  slideshow: 'One at a time, changing every few seconds.',
};

/** Hidden / Constant / Slideshow for one kind; saves as soon as it changes. */
export function DisplayChoice({
  name,
  value,
  disabled,
  onChange,
}: {
  name: string;
  value: PromotionDisplay;
  disabled: boolean;
  onChange: (display: PromotionDisplay) => void;
}): JSX.Element {
  return (
    <fieldset className="flex flex-wrap gap-2">
      <legend className="sr-only">How it shows</legend>
      {PROMOTION_DISPLAYS.map((display) => (
        <label
          key={display}
          title={HINTS[display]}
          className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 text-sm ${
            value === display ? 'border-brand-600 bg-brand-50 text-brand-800' : 'border-gray-300 text-gray-700'
          } ${disabled ? 'cursor-not-allowed opacity-50' : ''}`}
        >
          <input
            type="radio"
            name={name}
            className="sr-only"
            checked={value === display}
            disabled={disabled}
            onChange={() => onChange(display)}
          />
          {LABELS[display]}
        </label>
      ))}
    </fieldset>
  );
}
