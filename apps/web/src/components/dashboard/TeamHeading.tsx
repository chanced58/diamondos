import type { JSX } from 'react';
import Image from 'next/image';

/**
 * The dashboard's heading: the team's uploaded logo, large, beside its name.
 * The logo keeps its own proportions up to a maximum width, so a wide wordmark
 * isn't shrunk into a square. A team with no logo gets the name alone. The
 * mascot sits under the name unless the name already says it.
 */
export function TeamHeading({
  name,
  logoUrl,
  mascot,
  eyebrow,
}: {
  name: string;
  logoUrl: string | null | undefined;
  mascot?: string | null;
  eyebrow: string;
}): JSX.Element {
  const showMascot = !!mascot && !name.toLowerCase().includes(mascot.toLowerCase());
  return (
    <div className="flex min-w-0 items-center gap-4 sm:gap-6">
      {logoUrl ? (
        <Image
          src={logoUrl}
          alt=""
          width={128}
          height={128}
          unoptimized
          priority
          className="logo-chip h-24 w-auto max-w-[8rem] shrink-0 rounded-2xl object-contain p-1.5 sm:h-32 sm:max-w-[15rem]"
        />
      ) : null}
      <div className="min-w-0">
        <div className="eyebrow">{eyebrow}</div>
        <h1
          className={`display mt-1 break-words ${logoUrl ? 'text-[30px] sm:text-[44px]' : 'text-[34px]'}`}
        >
          {name}
        </h1>
        {showMascot && <p className="mt-1 text-lg font-semibold text-app-fg-muted">{mascot}</p>}
      </div>
    </div>
  );
}
