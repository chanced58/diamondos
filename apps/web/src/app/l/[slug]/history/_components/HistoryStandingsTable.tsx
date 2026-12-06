import type { HistoryStandingRow } from '@/lib/league-home/history';

function formatPct(pct: number): string {
  return pct.toFixed(3).replace(/^0/, '');
}

function formatGamesBack(gamesBack: number | null): string {
  return gamesBack === null ? '—' : String(gamesBack);
}

/** A past season's regular-season standings, counted from its imported games. */
export function HistoryStandingsTable({ rows }: { rows: HistoryStandingRow[] }): JSX.Element {
  if (rows.length === 0) {
    return <p className="text-sm text-app-fg-subtle">No regular-season games were imported for this season.</p>;
  }
  return (
    <div className="overflow-x-auto rounded-xl border border-app-border bg-app-surface">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-app-border text-left text-xs font-medium uppercase tracking-wider text-app-fg-muted">
            <th className="px-3 py-2.5">Team</th>
            <th className="px-2 py-2.5 text-center">GP</th>
            <th className="px-2 py-2.5 text-center">W</th>
            <th className="px-2 py-2.5 text-center">L</th>
            <th className="px-2 py-2.5 text-center">T</th>
            <th className="px-2 py-2.5 text-center">PCT</th>
            <th className="px-2 py-2.5 text-center">GB</th>
            <th className="px-2 py-2.5 text-center">RF</th>
            <th className="px-2 py-2.5 text-center">RA</th>
            <th className="px-2 py-2.5 text-center">DIFF</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-app-border">
          {rows.map((r) => (
            <tr key={r.key}>
              <td className="px-3 py-2.5 font-medium text-app-fg">{r.name}</td>
              <td className="mono px-2 py-2.5 text-center">{r.gamesPlayed}</td>
              <td className="mono px-2 py-2.5 text-center">{r.wins}</td>
              <td className="mono px-2 py-2.5 text-center">{r.losses}</td>
              <td className="mono px-2 py-2.5 text-center">{r.ties}</td>
              <td className="mono px-2 py-2.5 text-center font-semibold">{formatPct(r.pct)}</td>
              <td className="mono px-2 py-2.5 text-center">{formatGamesBack(r.gamesBack)}</td>
              <td className="mono px-2 py-2.5 text-center">{r.rf}</td>
              <td className="mono px-2 py-2.5 text-center">{r.ra}</td>
              <td
                className={`mono px-2 py-2.5 text-center font-semibold ${
                  r.diff >= 0 ? 'text-turf-700' : 'text-red-600'
                }`}
              >
                {r.diff > 0 ? `+${r.diff}` : r.diff}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
