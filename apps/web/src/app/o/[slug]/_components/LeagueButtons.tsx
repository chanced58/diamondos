import type { JSX } from 'react';
import NextImage from 'next/image';
import type { OrganizationHomeLeague } from '@/lib/organization-home/leagues';

/**
 * A button per league the organization home shows, to the league's own home
 * page. `narrow`: in the side column from the `lg` width, one across.
 */
export function LeagueButtons({ leagues, narrow = false }: { leagues: OrganizationHomeLeague[]; narrow?: boolean }): JSX.Element {
  if (leagues.length === 0) {
    return <p className="rounded-xl border border-gray-200 bg-white p-4 text-sm text-app-fg-muted">No leagues to show yet.</p>;
  }
  return (
    <ul className={`grid grid-cols-2 gap-3 md:grid-cols-3${narrow ? ' lg:grid-cols-1' : ''}`}>
      {leagues.map((league) => (
        <li key={league.id} className="flex flex-col">
          <a
            href={`/l/${league.slug}`}
            className="flex flex-1 items-center gap-3 rounded-xl border border-gray-200 bg-white p-4 shadow-sm transition hover:border-gray-300 hover:shadow"
          >
            {league.logoUrl ? (
              <NextImage
                width={40}
                height={40}
                unoptimized
                src={league.logoUrl}
                alt=""
                className="logo-chip h-10 w-10 shrink-0 rounded-full object-cover"
              />
            ) : null}
            <span className="min-w-0">
              <span className="block font-semibold text-app-fg">{league.name}</span>
              {league.currentSeason ? <span className="block text-sm text-app-fg-muted">{league.currentSeason}</span> : null}
            </span>
          </a>
          {league.teams && league.teams.length > 0 ? (
            <details className="mt-2 px-1 text-sm">
              <summary className="cursor-pointer text-app-fg-muted">Teams ({league.teams.length})</summary>
              <ul className="mt-1 space-y-1">
                {league.teams.map((team) => (
                  <li key={team.id}>
                    <a href={`/l/${league.slug}/team/${team.id}`} className="text-app-fg hover:underline">
                      {team.name}
                    </a>
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
