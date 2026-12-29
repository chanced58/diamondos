import type { JSX } from 'react';

/** The app's logo mark. Decorative: the name is written beside it wherever it shows. */
export function BrandMark({ size = 34 }: { size?: number }): JSX.Element {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src="/icons/brand-mark.png" alt="" width={size} height={size} style={{ flexShrink: 0 }} />
  );
}
