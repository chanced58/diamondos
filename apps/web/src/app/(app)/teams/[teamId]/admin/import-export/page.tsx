import type { JSX } from 'react';
import { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { Feature } from '@baseball/shared';
import { createServerClient } from '@/lib/supabase/server';
import { getUserAccess } from '@/lib/user-access';
import { getTeamFeatures } from '@/lib/features/effective-features';
import { isUuid, rosterServiceClient } from '@/lib/roster/roster-entry-pages';

export const metadata: Metadata = { title: 'Import & Export' };

/** `/teams/[teamId]/admin/import-export`: the tools that move game stats in and out of InningLink. */
export default async function ImportExportPage({
  params,
}: {
  params: { teamId: string };
}): Promise<JSX.Element> {
  const { teamId } = params;
  const { data: { user } } = await createServerClient().auth.getUser();
  if (!user) redirect('/login');
  if (!isUuid(teamId)) notFound();

  const { isCoach } = await getUserAccess(teamId, user.id);
  if (!isCoach) notFound();

  const [teamResult, teamFeatures] = await Promise.all([
    rosterServiceClient().from('teams').select('name').eq('id', teamId).maybeSingle(),
    getTeamFeatures(teamId),
  ]);
  if (teamResult.error) {
    console.error(`[import-export] team read failed team=${teamId} user=${user.id}:`, teamResult.error);
    throw new Error('Unable to load this team. Please try again.');
  }
  if (!teamResult.data) notFound();

  return (
    <div className="p-8 max-w-3xl">
      <Link href={`/teams/${teamId}/admin`} className="text-sm text-brand-700 hover:underline">
        ← Back to Team Admin
      </Link>
      <h1 className="text-2xl font-bold text-gray-900 mt-4 mb-1">Import &amp; Export</h1>
      <p className="text-gray-500 mb-8">{teamResult.data.name as string}</p>

      <div className="space-y-6">
        <ToolCard
          title="GameChanger"
          description="Bring a game your team scored in GameChanger into its game on your schedule: upload the game's stats export and match each player to your roster."
          href={`/teams/${teamId}/import/gamechanger`}
          action="Import a game from GameChanger"
        />
        {teamFeatures.has(Feature.MAXPREPS_EXPORT) && (
          <ToolCard
            title="MaxPreps"
            description="Download your finished games' stats as files your high school team can upload to MaxPreps."
            href={`/teams/${teamId}/export/maxpreps`}
            action="Export games to MaxPreps"
          />
        )}
      </div>
    </div>
  );
}

function ToolCard({
  title,
  description,
  href,
  action,
}: {
  title: string;
  description: string;
  href: string;
  action: string;
}): JSX.Element {
  return (
    <section className="bg-white border border-gray-200 rounded-xl p-5">
      <h2 className="font-semibold text-gray-900 mb-1">{title}</h2>
      <p className="text-sm text-gray-500 mb-4">{description}</p>
      <Link
        href={href}
        className="inline-block text-sm font-medium bg-brand-700 text-white px-4 py-2 rounded-lg hover:bg-brand-800 transition-colors"
      >
        {action}
      </Link>
    </section>
  );
}
