import type { JSX } from 'react';
import Image from 'next/image';
import { TeamInitials } from '@/components/ui/TeamInitials';

/** Lowercase words separated and surrounded by single spaces. */
function paddedWords(text: string): string {
  return ` ${text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
}

/** Whether `text` has `phrase` as whole words, ignoring case: "Ramsey High" doesn't have "Rams". */
function containsPhrase(text: string, phrase: string): boolean {
  return paddedWords(text).includes(paddedWords(phrase));
}

/**
 * The dashboard's heading: the team's uploaded logo, large, beside its name.
 * The logo keeps its own proportions up to a maximum width, so a wide wordmark
 * isn't shrunk into a square. A team with no logo gets its initials. The mascot
 * sits under the name unless the name already says it.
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
  const showMascot = !!mascot && !containsPhrase(name, mascot);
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
      ) : (
        <TeamInitials name={name} className="h-24 w-24 rounded-2xl text-4xl sm:h-32 sm:w-32 sm:text-5xl" />
      )}
      <div className="min-w-0">
        <div className="eyebrow">{eyebrow}</div>
        <h1 className="display mt-1 break-words text-[30px] sm:text-[44px]">{name}</h1>
        {showMascot && <p className="mt-1 text-lg font-semibold text-app-fg-muted">{mascot}</p>}
      </div>
    </div>
  );
}
