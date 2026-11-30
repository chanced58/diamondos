import type { JSX } from 'react';
import type { TeamScheduleSummary } from '@baseball/shared';

interface DraftSummaryTableProps {
  summary: TeamScheduleSummary[];
  teamNames: Map<string, string>;
  showDivisions: boolean;
  showDoubleheaders: boolean;
}

const CELL = 'px-3 py-1.5 text-right tabular-nums';
const HEAD = 'px-3 py-1.5 text-right font-medium';

/** Each team's games in the draft (and already-booked season games), flagging teams short of their matchups. */
export function DraftSummaryTable({
  summary,
  teamNames,
  showDivisions,
  showDoubleheaders,
}: DraftSummaryTableProps): JSX.Element {
  const rows = [...summary].sort((a, b) =>
    (teamNames.get(a.teamId) ?? '').localeCompare(teamNames.get(b.teamId) ?? ''),
  );
  return (
    <div className="overflow-x-auto rounded-lg border border-gray-200 bg-white">
      <table className="min-w-full text-sm">
        <caption className="sr-only">Team schedule summary</caption>
        <thead className="bg-gray-50 text-xs text-gray-600">
          <tr>
            <th className="px-3 py-1.5 text-left font-medium">Team</th>
            <th className={HEAD}>Games</th>
            <th className={HEAD}>Home</th>
            <th className={HEAD}>Away</th>
            {showDivisions ? <th className={HEAD}>In-div</th> : null}
            {showDivisions ? <th className={HEAD}>Cross-div</th> : null}
            {showDoubleheaders ? <th className={HEAD}>DH</th> : null}
            <th className="px-3 py-1.5" aria-label="Status" />
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100 text-gray-800">
          {rows.map((row) => {
            const short = row.required - row.games;
            return (
              <tr key={row.teamId}>
                <td className="px-3 py-1.5">{teamNames.get(row.teamId) ?? 'Unknown team'}</td>
                <td className={CELL}>{row.games}</td>
                <td className={CELL}>{row.home}</td>
                <td className={CELL}>{row.away}</td>
                {showDivisions ? <td className={CELL}>{row.sameDivision}</td> : null}
                {showDivisions ? <td className={CELL}>{row.otherDivision}</td> : null}
                {showDoubleheaders ? <td className={CELL}>{row.doubleheaders}</td> : null}
                <td className="px-3 py-1.5 text-xs font-medium text-amber-800">
                  {short > 0 ? `short ${short}` : ''}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
