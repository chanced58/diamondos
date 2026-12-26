import type { JSX } from 'react';
import { teamInitials } from '@baseball/shared';

/**
 * A team's default logo when none is uploaded: its initials on plain gray, the
 * same in every theme (a Light island). Hidden from screen readers, since the
 * team's name is always beside it. `className` sets the size, corners and text.
 */
export function TeamInitials({ name, className }: { name: string; className: string }): JSX.Element {
  return (
    <span
      aria-hidden="true"
      data-theme="light"
      data-team-initials=""
      className={`flex shrink-0 select-none items-center justify-center bg-gray-600 font-bold text-white ${className}`}
    >
      {teamInitials(name)}
    </span>
  );
}
