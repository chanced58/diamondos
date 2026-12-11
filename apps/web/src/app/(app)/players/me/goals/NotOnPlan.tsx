import type { JSX } from 'react';

/** Shown on the personal goals pages when none of the player's teams has goals and notes on its plan. */
export function NotOnPlan(): JSX.Element {
  return (
    <div className="max-w-2xl">
      <h1 className="text-xl font-semibold text-gray-900 mb-1">Personal goals</h1>
      <p className="text-sm text-gray-500">Goals &amp; notes aren&apos;t included in your team&apos;s plan.</p>
    </div>
  );
}
