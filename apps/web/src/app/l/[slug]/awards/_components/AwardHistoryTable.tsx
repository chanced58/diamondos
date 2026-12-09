import type { JSX, ReactNode } from 'react';

export interface AwardHistoryRow {
  season: string;
  entries: Array<{ key: string; main: ReactNode; sub: ReactNode | null }>;
}

/** Seasons, newest first, with who won: the champion or an award's winners. */
export function AwardHistoryTable({ rows, winnerHeading }: { rows: AwardHistoryRow[]; winnerHeading: string }): JSX.Element {
  return (
    <div className="overflow-x-auto rounded-xl border border-app-border bg-app-surface">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-app-border text-left text-xs font-medium uppercase tracking-wider text-app-fg-muted">
            <th className="w-40 px-3 py-2.5">Season</th>
            <th className="px-3 py-2.5">{winnerHeading}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-app-border">
          {rows.map((r) => (
            <tr key={r.season}>
              <td className="px-3 py-2.5 align-top text-app-fg-muted">{r.season}</td>
              <td className="space-y-1 px-3 py-2.5">
                {r.entries.map((e) => (
                  <div key={e.key}>
                    <span className="font-medium text-app-fg">{e.main}</span>
                    {e.sub ? <span className="text-app-fg-subtle"> — {e.sub}</span> : null}
                  </div>
                ))}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
