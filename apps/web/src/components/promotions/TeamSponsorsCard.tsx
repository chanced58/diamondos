import type { JSX } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { loadTeamSponsorsAdmin } from '@/lib/services/teams/team-sponsors';
import type { TeamSponsorOwner } from '@/lib/services/promotions/owner';
import { TeamSponsorsManager } from './TeamSponsorsManager';

/**
 * A "Sponsors" section for a team's admin pages. Left out when the viewer may
 * not manage the team's sponsors or the team isn't found; a failed read shows
 * a short error line instead of the page failing.
 */
export async function TeamSponsorsCard({
  db,
  userId,
  owner,
}: {
  db: SupabaseClient;
  userId: string;
  owner: TeamSponsorOwner;
}): Promise<JSX.Element | null> {
  const result = await loadTeamSponsorsAdmin(db, userId, { ownerKind: owner.kind, ownerId: owner.id });
  if (!result.ok && (result.code === 'forbidden' || result.code === 'not_found')) return null;
  return (
    <section className="mt-10">
      <h2 className="text-lg font-semibold text-gray-900 mb-3">Sponsors</h2>
      {result.ok ? (
        <TeamSponsorsManager owner={owner} initial={result.data} />
      ) : (
        <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          Sponsors could not be loaded. Try again.
        </p>
      )}
    </section>
  );
}
