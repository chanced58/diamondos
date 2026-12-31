import type { JSX } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/stateless-client';
import { createServerClient } from '@/lib/supabase/server';
import { resolveAdminLeague } from '@/lib/league-admin/resolve-admin-league';
import { loadLeagueAwardsAdmin } from '@/lib/services/league-admin/league-awards';
import { LeagueAwardsManager } from './LeagueAwardsManager';

export const metadata: Metadata = { title: 'Awards' };

/** League admin: the League Champion of every season and the league's own awards. */
export default async function LeagueAwardsPage({
  searchParams,
}: {
  searchParams: { leagueId?: string };
}): Promise<JSX.Element | null> {
  const supabase = createServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect('/login');

  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  // An admin-only page: land on a league the user administers, not a manager seat.
  const league = await resolveAdminLeague(supabase, db, user.id, searchParams.leagueId, { preferAdmin: true });
  if (!league) redirect('/dashboard');

  const adminHref = `/league/admin?leagueId=${encodeURIComponent(league.id)}`;
  const result = await loadLeagueAwardsAdmin(db, user.id, { leagueId: league.id });
  if (!result.ok) {
    if (result.code !== 'failed') redirect(adminHref);
    return (
      <div className="max-w-3xl mx-auto space-y-2">
        <h1 className="text-xl font-semibold text-gray-900">Awards</h1>
        <p className="text-sm text-gray-500">{league.name}</p>
        <p role="alert" className="text-sm text-red-600">
          The awards could not be loaded. Reload the page to try again.
        </p>
      </div>
    );
  }
  if (!result.data.setupComplete) redirect(`/league/setup?leagueId=${encodeURIComponent(league.id)}`);

  return (
    <div className="max-w-4xl mx-auto space-y-4">
      <div>
        <Link href={adminHref} className="text-sm text-brand-700 hover:underline">
          ← League Admin
        </Link>
        <h1 className="mt-1 text-xl font-semibold text-gray-900">Awards</h1>
        <p className="text-sm text-gray-500">{league.name}</p>
      </div>
      <LeagueAwardsManager key={league.id} view={result.data} readOnly={false} />
    </div>
  );
}
