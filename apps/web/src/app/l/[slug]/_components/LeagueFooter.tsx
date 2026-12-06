const LINK = 'text-sm font-semibold text-app-fg-muted hover:text-app-fg';

/**
 * The league page's footer links, shown whatever sections the league turns
 * off: League stats always, League history when the league has imported games.
 */
export function LeagueFooter({
  slug,
  statsHref,
  hasHistory,
}: {
  slug: string;
  statsHref: string;
  hasHistory: boolean;
}): JSX.Element {
  return (
    <footer className="flex justify-center gap-6">
      <a href={statsHref} className={LINK}>
        League stats
      </a>
      {hasHistory && (
        <a href={`/l/${slug}/history`} className={LINK}>
          League history
        </a>
      )}
    </footer>
  );
}
