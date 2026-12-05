import type { JSX } from 'react';

/** Shown on the league home while the current season has nothing in it yet. */
export function NotStartedNote({
  slug,
  season,
  latestPlayed,
}: {
  slug: string;
  season: string;
  latestPlayed: string | null;
}): JSX.Element {
  return (
    <p role="status" className="rounded-lg border border-app-border bg-app-surface-2 px-4 py-3 text-sm text-app-fg-muted">
      {latestPlayed ? (
        <>
          {season} hasn&apos;t started yet — see{' '}
          <a href={`/l/${slug}?season=${encodeURIComponent(latestPlayed)}`} className="font-semibold text-app-fg underline">
            {latestPlayed}
          </a>
        </>
      ) : (
        <>{season} hasn&apos;t started yet.</>
      )}
    </p>
  );
}
