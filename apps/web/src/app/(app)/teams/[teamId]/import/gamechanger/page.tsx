import type { JSX } from 'react';
import { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { createServerClient } from '@/lib/supabase/server';
import { isUuid, rosterServiceClient, type SearchParams } from '@/lib/roster/roster-entry-pages';
import { listImportableGames } from '@/lib/services/games/gamechanger-import';
import { GameChangerImportClient } from './GameChangerImportClient';
import { commitGameChangerImportAction, previewGameChangerImportAction } from './actions';

export const metadata: Metadata = { title: 'Import from GameChanger' };
export const dynamic = 'force-dynamic';

/** `/teams/[teamId]/import/gamechanger[?gameId=]`: coaches import one game's GameChanger stats export. */
export default async function GameChangerImportPage({
  params,
  searchParams,
}: {
  params: { teamId: string };
  searchParams: SearchParams;
}): Promise<JSX.Element> {
  const { teamId } = params;
  const { data: { user } } = await createServerClient().auth.getUser();
  if (!user) redirect('/login');
  if (!isUuid(teamId)) notFound();

  const db = rosterServiceClient();
  const games = await listImportableGames(db, user.id, { teamId });
  if (!games.ok) {
    if (games.code === 'forbidden' || games.code === 'not_found') notFound();
    throw new Error(games.error);
  }

  const { data: team, error } = await db.from('teams').select('name').eq('id', teamId).maybeSingle();
  if (error) {
    console.error(`[games.import] team read failed team=${teamId} actor=${user.id}:`, error);
    throw new Error('Unable to load this team. Please try again.');
  }
  if (!team) notFound();

  const requested = typeof searchParams.gameId === 'string' && isUuid(searchParams.gameId) ? searchParams.gameId : null;

  return (
    <div className="p-8 max-w-3xl">
      <Link
        href={requested ? `/games/${requested}` : `/teams/${teamId}/admin/import-export`}
        className="text-sm text-brand-700 hover:underline"
      >
        {requested ? '← Back to the game' : '← Back to Import & Export'}
      </Link>
      <div className="mt-4">
        <GameChangerImportClient
          key={`${teamId}:${requested ?? ''}`}
          teamId={teamId}
          teamName={team.name as string}
          games={games.data}
          initialGameId={requested}
          onPreview={previewGameChangerImportAction}
          onCommit={commitGameChangerImportAction}
        />
      </div>
    </div>
  );
}
