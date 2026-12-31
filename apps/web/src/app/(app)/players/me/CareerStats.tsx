import type { JSX } from 'react';
import { createClient } from '@/lib/supabase/stateless-client';
import type { StatCell } from '@baseball/shared';
import type { ImportedPlayerSeasonStats } from '@baseball/database';
import { battingCells, pitchingCells } from '@/lib/stats/career-stat-cells';
import { loadCareerStats } from '@/lib/stats/load-career-stats';

interface Props {
  userId: string;
  firstName: string;
  lastName: string;
}

/**
 * Career batting and pitching for every players.id this user owns, across all
 * their teams (aggregation in `computeCareerStats`).
 */
export async function CareerStats({ userId, firstName, lastName }: Props): Promise<JSX.Element> {
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceKey) {
    return <div className="text-sm text-gray-400">Stats unavailable.</div>;
  }
  // Service role is used here because career stats aggregate across every
  // team this user has played for — RLS on game_events is scoped per-team
  // and wouldn't return cross-team rows. Callers must have already
  // authorized the request (owner dashboard checks auth.getUser; public
  // page checks is_player_pro and is_public).
  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, serviceKey);

  const { career, seasons, imported } = await loadCareerStats(db, userId, firstName, lastName);
  if (!career && imported.length === 0) {
    return (
      <div className="bg-white border border-gray-200 rounded-xl px-5 py-8 text-center text-gray-500">
        <p className="text-sm">No career stats yet.</p>
        <p className="text-xs text-gray-400 mt-1">
          Once you&apos;re on a roster and games get scored, stats will appear here.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {career && (
        <section>
          <h3 className="text-sm font-semibold text-gray-700 uppercase tracking-wide mb-3">
            Career totals
          </h3>
          <div className="space-y-4">
            {career.batting && <StatGrid cells={battingCells(career.batting)} />}
            {career.pitching && <StatGrid cells={pitchingCells(career.pitching)} />}
            {!career.batting && !career.pitching && (
              <div className="text-sm text-gray-400">No stats recorded yet.</div>
            )}
          </div>
        </section>
      )}

      {seasons.length > 0 && (
        <section>
          <h3 className="text-sm font-semibold text-gray-700 uppercase tracking-wide mb-3">
            By season
          </h3>
          <div className="space-y-6">
            {seasons.map((s) => (
              <div key={s.key} className="bg-white border border-gray-200 rounded-xl p-4">
                <div className="flex justify-between items-baseline mb-3">
                  <p className="text-sm font-semibold text-gray-900">{s.teamName}</p>
                  <p className="text-xs text-gray-500">{s.seasonName}</p>
                </div>
                {s.batting && <StatGrid cells={battingCells(s.batting)} />}
                {s.pitching && <div className="mt-3"><StatGrid cells={pitchingCells(s.pitching)} /></div>}
              </div>
            ))}
          </div>
        </section>
      )}

      {imported.length > 0 && <ImportedStatsSection stats={imported} />}
    </div>
  );
}

// ---------------------------------------------------------------------------

function StatGrid({ cells }: { cells: StatCell[] }): JSX.Element {
  return (
    <div className="grid grid-cols-4 md:grid-cols-6 gap-2">
      {cells.map(({ label, value }) => (
        <div key={label} className="bg-white border border-gray-200 rounded-lg p-2 text-center">
          <p className="text-[10px] text-gray-400 mb-0.5 uppercase tracking-wide">{label}</p>
          <p className="text-sm font-bold text-gray-900 tabular-nums">{value}</p>
        </div>
      ))}
    </div>
  );
}

function ImportedStatsSection({ stats }: { stats: ImportedPlayerSeasonStats[] }): JSX.Element {
  return (
    <section>
      <h3 className="mb-3 text-sm font-semibold uppercase tracking-wide text-gray-700">
        Imported scorebook stats
      </h3>
      <p className="mb-3 text-xs text-gray-500">
        Historical stats imported from a league scorebook. These are shown separately
        from live event-derived totals.
      </p>
      <div className="space-y-4">
        {stats.map((row) => (
          <div key={row.key} className="rounded-xl border border-blue-100 bg-blue-50 p-4">
            <div className="mb-3 flex items-baseline justify-between">
              <p className="text-sm font-semibold text-gray-900">{row.playerName}</p>
              <p className="text-xs text-blue-700">
                {row.seasonLabel ?? row.seasonYear} · Imported
              </p>
            </div>
            {row.batting && <StatGrid cells={battingCells(row.batting)} />}
            {row.pitching && <div className="mt-3"><StatGrid cells={pitchingCells(row.pitching)} /></div>}
          </div>
        ))}
      </div>
    </section>
  );
}
