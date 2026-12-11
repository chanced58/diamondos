import type { JSX } from 'react';
import Link from 'next/link';
import { POSITION_ABBREVIATIONS } from '@baseball/shared';
import type { MinimalRoster as MinimalRosterData } from '@/lib/roster/minimal-roster';

const ROLE_LABELS: Record<string, string> = {
  head_coach: 'Head Coach',
  assistant_coach: 'Assistant Coach',
  athletic_director: 'Athletic Director',
  scorekeeper: 'Scorekeeper',
  staff: 'Staff',
};

const thClass = 'text-left px-4 py-3 text-gray-500 font-medium';

function SectionHeading({ title, count }: { title: string; count: number }): JSX.Element {
  return (
    <div className="flex items-center gap-2 mb-3">
      <h2 className="text-base font-semibold text-gray-900">{title}</h2>
      <span className="text-xs bg-gray-100 text-gray-500 px-2 py-0.5 rounded-full font-medium">{count}</span>
    </div>
  );
}

/** The roster as players and parents see it: teammates and coaches, no contact details. */
export function MinimalRoster({
  teamId,
  seasonName,
  roster,
}: {
  teamId: string;
  seasonName: string | null;
  roster: MinimalRosterData;
}): JSX.Element {
  return (
    <div className="p-8 space-y-10">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Roster</h1>
        {seasonName && <p className="text-gray-500 text-sm mt-1">{seasonName}</p>}
      </div>

      <section>
        <SectionHeading title="Players" count={roster.players.length} />
        {roster.players.length === 0 ? (
          <p className="text-sm text-gray-400 py-4">No players on the roster yet.</p>
        ) : (
          <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 border-b border-gray-200">
                <tr>
                  <th className={`${thClass} w-12`}>#</th>
                  <th className={thClass}>Name</th>
                  <th className={thClass}>Pos</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {roster.players.map((player) => (
                  <tr key={player.id}>
                    <td className="px-4 py-3 font-mono text-gray-500">{player.jerseyNumber ?? '—'}</td>
                    <td className="px-4 py-3 font-medium text-gray-900">
                      {player.canOpen ? (
                        <Link href={`/teams/${teamId}/roster/${player.id}`} className="hover:text-brand-700 transition-colors">
                          {player.lastName}, {player.firstName}
                        </Link>
                      ) : (
                        <span>
                          {player.lastName}, {player.firstName}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-gray-600">
                      {(player.position && POSITION_ABBREVIATIONS[player.position]) || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section>
        <SectionHeading title="Coaches & Staff" count={roster.staff.length} />
        {roster.staff.length === 0 ? (
          <p className="text-sm text-gray-400 py-4">No coaching staff added yet.</p>
        ) : (
          <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 border-b border-gray-200">
                <tr>
                  <th className={thClass}>Name</th>
                  <th className={thClass}>Role</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {roster.staff.map((member) => (
                  <tr key={member.id}>
                    <td className="px-4 py-3 font-medium text-gray-900">{member.name}</td>
                    <td className="px-4 py-3 text-gray-600">{ROLE_LABELS[member.role] ?? member.role}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
