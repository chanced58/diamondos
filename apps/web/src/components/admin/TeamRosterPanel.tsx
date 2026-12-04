import type { JSX } from 'react';
import Link from 'next/link';

const TH = 'px-4 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide';
const SECTION_HEADING = 'text-sm font-semibold text-gray-500 uppercase tracking-wide mb-3';

export interface TeamRosterPanelProps {
  team: { id: string; name: string };
  roster: Array<{ playerId: string; name: string; jerseyNumber: string | null; isPro: boolean }>;
  staff: Array<{ userId: string; name: string; role: string }>;
}

function roleLabel(role: string): string {
  const words = role.replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** A team's roster and staff on the platform admin team pages (`loadTeamDetail` data), with "Enter team". */
export function TeamRosterPanel({ team, roster, staff }: TeamRosterPanelProps): JSX.Element {
  return (
    <div>
      <Link
        href={`/teams/${team.id}/admin`}
        className="inline-block bg-brand-700 text-white text-sm font-semibold px-4 py-2 rounded-lg hover:bg-brand-800 transition-colors mb-8"
      >
        Enter team &rarr;
      </Link>

      <h2 className={SECTION_HEADING}>Roster</h2>
      {roster.length === 0 ? (
        <p className="text-gray-400 text-sm">No players on this team.</p>
      ) : (
        <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 border-b border-gray-200">
              <tr>
                <th className={`text-left ${TH}`}>Player</th>
                <th className={`text-left ${TH}`}>#</th>
                <th className={`text-left ${TH}`}>Pro</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {roster.map((player) => (
                <tr key={player.playerId}>
                  <td className="px-4 py-3 text-gray-900">{player.name}</td>
                  <td className="px-4 py-3 text-gray-600">{player.jerseyNumber ?? <span className="text-gray-300">&mdash;</span>}</td>
                  <td className="px-4 py-3">
                    {player.isPro && (
                      <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-brand-50 text-brand-700">Pro</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <h2 className={`${SECTION_HEADING} mt-10`}>Staff</h2>
      {staff.length === 0 ? (
        <p className="text-gray-400 text-sm">No staff on this team.</p>
      ) : (
        <ul className="bg-white border border-gray-200 rounded-xl divide-y divide-gray-100">
          {staff.map((member) => (
            <li key={`${member.userId}-${member.role}`} className="flex items-center justify-between px-4 py-3 text-sm">
              <span className="text-gray-900">{member.name || 'Unknown'}</span>
              <span className="text-gray-500">{roleLabel(member.role)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
