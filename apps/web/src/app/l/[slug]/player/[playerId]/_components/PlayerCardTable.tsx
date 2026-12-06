import type { CardRow, CardTable } from '@/lib/league-home/player-page';

const ROW_LABEL: Record<CardRow['kind'], string | null> = { season: null, total: 'Total', career: 'Career' };

/** One table of the player's card: season rows, Total rows and the Career row. */
export function PlayerCardTable({
  caption,
  table,
  showLeagueColumn,
  footnote,
}: {
  caption: string;
  table: CardTable;
  showLeagueColumn: boolean;
  footnote?: string | null;
}): JSX.Element {
  return (
    <div>
      <div className="overflow-x-auto rounded-xl border border-app-border bg-app-surface">
        <table className="w-full text-sm">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr className="border-b border-app-border text-left text-xs font-medium uppercase tracking-wider text-app-fg-muted">
              <th scope="col" className="sticky left-0 z-10 bg-app-surface px-3 py-2.5">
                Season
              </th>
              {showLeagueColumn ? (
                <th scope="col" className="px-3 py-2.5">
                  League
                </th>
              ) : null}
              <th scope="col" className="px-3 py-2.5">
                Team
              </th>
              {table.columns.map((c) => (
                <th key={c.key} scope="col" className="px-2 py-2.5 text-center">
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-app-border">
            {table.rows.map((row, index) => {
              const label = ROW_LABEL[row.kind];
              const strong = row.kind !== 'season';
              return (
                <tr
                  key={`${row.kind}-${row.season ?? ''}-${row.league?.href ?? ''}-${row.team?.name ?? ''}-${index}`}
                  className={`${strong ? 'font-semibold text-app-fg' : ''} ${row.kind === 'career' ? 'border-t-2 border-app-border' : ''}`}
                >
                  <td className="sticky left-0 z-10 whitespace-nowrap bg-app-surface px-3 py-2.5 font-medium text-app-fg">
                    {label ?? row.season}
                  </td>
                  {showLeagueColumn ? (
                    <td className="whitespace-nowrap px-3 py-2.5">
                      {row.league && row.kind === 'season' ? (
                        <a href={row.league.href} className="hover:underline">
                          {row.league.name}
                        </a>
                      ) : null}
                    </td>
                  ) : null}
                  <td className="whitespace-nowrap px-3 py-2.5">
                    {row.team ? (
                      row.team.href ? (
                        <a href={row.team.href} className="hover:underline">
                          {row.team.name}
                        </a>
                      ) : (
                        row.team.name
                      )
                    ) : null}
                  </td>
                  {table.columns.map((c) => (
                    <td key={c.key} className="mono px-2 py-2.5 text-center">
                      {row.cells[c.key]}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {footnote ? <p className="mt-2 text-xs text-app-fg-muted">{footnote}</p> : null}
    </div>
  );
}
