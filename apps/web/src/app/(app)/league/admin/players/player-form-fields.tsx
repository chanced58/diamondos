import type { JSX } from 'react';

export const POSITIONS = [
  'pitcher','catcher','first_base','second_base','third_base','shortstop',
  'left_field','center_field','right_field','designated_hitter','utility','infield','outfield',
] as const;

export type Position = typeof POSITIONS[number];

export function Field({ label, children }: { label: string; children: React.ReactNode }): JSX.Element {
  return (
    <label className="text-xs font-medium text-gray-600 flex flex-col gap-1">
      {label}
      {children}
    </label>
  );
}
