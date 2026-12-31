import type { JSX, ReactNode } from 'react';

/**
 * The live scorer and authenticated practice use a Light island. The public
 * demo may inherit the resolved page theme. Both modes use the shared palette.
 */
export function ScorerLightScope({
  children,
  inheritAppearance = false,
}: {
  children: ReactNode;
  inheritAppearance?: boolean;
}): JSX.Element {
  return (
    <div data-theme={inheritAppearance ? undefined : 'light'} className="min-h-full bg-app-bg text-app-fg">
      {children}
    </div>
  );
}
