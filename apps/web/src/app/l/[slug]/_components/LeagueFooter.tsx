const LINK = 'text-sm font-semibold text-app-fg-muted hover:text-app-fg';

/**
 * The league page's footer links, shown whatever sections the league turns
 * off: its organization's home page when it belongs to a real organization,
 * League stats always, League history when the league has imported games.
 */
export function LeagueFooter({
  slug,
  statsHref,
  hasHistory,
  organization = null,
}: {
  slug: string;
  statsHref: string;
  hasHistory: boolean;
  organization?: { name: string; slug: string } | null;
}): JSX.Element {
  return (
    <footer className="flex flex-wrap justify-center gap-6">
      {organization && (
        <a href={`/o/${organization.slug}`} className={LINK}>
          Part of {organization.name} →
        </a>
      )}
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
