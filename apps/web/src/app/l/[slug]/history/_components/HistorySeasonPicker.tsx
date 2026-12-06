import type { HistorySeason } from '@/lib/league-home/history';

/** One link per imported season; the chosen one marked current. */
export function HistorySeasonPicker({
  slug,
  seasons,
  active,
}: {
  slug: string;
  seasons: HistorySeason[];
  active: string;
}): JSX.Element | null {
  if (seasons.length < 2) return null;
  return (
    <nav aria-label="Season" className="flex flex-wrap gap-1 rounded-lg border border-app-border bg-app-surface-2 p-0.5 text-sm">
      {seasons.map((s) => (
        <a
          key={s.key}
          href={`/l/${slug}/history?season=${encodeURIComponent(s.key)}`}
          aria-current={s.key === active ? 'true' : undefined}
          className={`rounded-md px-2.5 py-1 font-semibold transition-colors ${
            s.key === active ? 'bg-app-surface text-app-fg shadow-sm' : 'text-app-fg-muted hover:text-app-fg'
          }`}
        >
          {s.label}
        </a>
      ))}
    </nav>
  );
}
