import type { JSX } from 'react';
import { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { createClient } from '@supabase/supabase-js';
import { createServerClient } from '@/lib/supabase/server';
import { getLeaguesForOrganization } from '@baseball/database';
import { AddExistingLeagueForm, MoveLeagueForm } from './league-controls';

export const metadata: Metadata = { title: 'Organization — Platform Admin' };

export default async function PlatformAdminOrganizationPage({
  params,
}: {
  params: { organizationId: string };
}): Promise<JSX.Element> {
  const auth = createServerClient();
  const { data: { user } } = await auth.auth.getUser();
  if (!user) redirect('/login');

  const db = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  );

  const { data: profile, error: profileError } = await db
    .from('user_profiles')
    .select('is_platform_admin')
    .eq('id', user.id)
    .maybeSingle();
  if (profileError) {
    console.error(`[admin-organizations] platform admin check failed (organization page) user=${user.id}:`, profileError);
    throw new Error('Could not check platform admin access.');
  }

  if (!profile?.is_platform_admin) redirect('/admin');

  const { data: organization, error: organizationError } = await db
    .from('organizations')
    .select('id, name, state_code')
    .eq('id', params.organizationId)
    .maybeSingle();
  if (organizationError) {
    console.error(`[admin-organizations] organization read failed organization=${params.organizationId}:`, organizationError);
    throw new Error('Could not load the organization.');
  }
  if (!organization) notFound();

  const [leagues, otherLeaguesRead, organizationsRead] = await Promise.all([
    getLeaguesForOrganization(db, organization.id),
    db.from('leagues').select('id, name').neq('organization_id', organization.id).order('name'),
    db.from('organizations').select('id, name').neq('id', organization.id).order('name'),
  ]);
  if (otherLeaguesRead.error) {
    console.error(`[admin-organizations] other leagues read failed organization=${organization.id}:`, otherLeaguesRead.error);
  }
  if (organizationsRead.error) {
    console.error(`[admin-organizations] other organizations read failed organization=${organization.id}:`, organizationsRead.error);
  }
  const otherLeagues = (otherLeaguesRead.data ?? []) as Array<{ id: string; name: string }>;
  const otherOrganizations = (organizationsRead.data ?? []) as Array<{ id: string; name: string }>;

  return (
    <div className="p-8 max-w-4xl">
      <div className="flex items-center gap-3 mb-1">
        <Link href="/admin/organizations" className="text-sm text-brand-700 hover:underline">
          &larr; Organizations
        </Link>
      </div>
      <h1 className="text-2xl font-bold text-gray-900 mt-3 mb-1">{organization.name}</h1>
      {organization.state_code && <p className="text-gray-500 mb-8">{organization.state_code}</p>}

      <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mt-8 mb-3">Leagues</h2>
      {leagues.length === 0 ? (
        <p className="text-gray-400 text-sm">No leagues in this organization yet.</p>
      ) : (
        <div className="bg-white border border-gray-200 rounded-xl divide-y divide-gray-100">
          {leagues.map((league) => (
            <div key={league.id} className="flex items-start justify-between gap-4 px-4 py-3">
              <Link href={`/admin/leagues/${league.id}`} className="font-medium text-gray-900 hover:underline">
                {league.name}
              </Link>
              <MoveLeagueForm
                leagueId={league.id}
                leagueName={league.name}
                currentOrganizationId={organization.id}
                organizations={otherOrganizations}
              />
            </div>
          ))}
        </div>
      )}

      <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mt-10 mb-3">
        Add existing league
      </h2>
      <div className="bg-white border border-gray-200 rounded-xl p-5">
        {otherLeaguesRead.error ? (
          <p className="text-sm text-red-600">Couldn&apos;t load leagues. Refresh to try again.</p>
        ) : (
          <AddExistingLeagueForm organizationId={organization.id} leagues={otherLeagues} />
        )}
      </div>
    </div>
  );
}
