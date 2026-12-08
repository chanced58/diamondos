import type { JSX } from 'react';
import NextImage from 'next/image';

/** The organization home page's header: logo, name and state, on the league hero's fill. */
export function OrganizationHero({
  name,
  logoUrl,
  stateCode,
}: {
  name: string;
  logoUrl: string | null;
  stateCode: string | null;
}): JSX.Element {
  return (
    <header
      className="league-hero relative overflow-hidden rounded-2xl p-8 text-white shadow"
      style={{ background: 'var(--league-hero-bg, var(--league-hero-default, var(--app-brand)))' }}
    >
      <div className="flex items-center gap-4">
        {logoUrl ? (
          <NextImage
            width={64}
            height={64}
            unoptimized
            src={logoUrl}
            alt=""
            className="logo-chip h-16 w-16 rounded-full bg-white/20 object-cover"
          />
        ) : null}
        <div>
          <h1 className="display text-3xl font-bold drop-shadow">{name}</h1>
          {stateCode ? <p className="league-hero-soft opacity-90 drop-shadow">{stateCode}</p> : null}
        </div>
      </div>
    </header>
  );
}
