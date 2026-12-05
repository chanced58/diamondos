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

/**
 * The enabled section the note follows: the standings, else the hero; null
 * when neither shows, and the note then leads the page.
 */
export function notStartedNoteAfter(enabledSectionIds: readonly string[]): 'standings' | 'hero' | null {
  if (enabledSectionIds.includes('standings')) return 'standings';
  if (enabledSectionIds.includes('hero')) return 'hero';
  return null;
}
