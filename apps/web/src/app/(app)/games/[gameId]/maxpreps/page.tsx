import type { JSX } from 'react';
import { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { MAXPREPS_FILE_NAME, formatDate } from '@baseball/shared';
import { DownloadButton } from '@/components/maxpreps/DownloadButton';
import { LeftOutPlayers } from '@/components/maxpreps/LeftOutPlayers';
import { UploadSteps } from '@/components/maxpreps/UploadSteps';
import { isUuid, rosterServiceClient } from '@/lib/roster/roster-entry-pages';
import { loadMaxPrepsGame } from '@/lib/services/games/maxpreps-export';
import { createServerClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Export to MaxPreps' };
export const dynamic = 'force-dynamic';

/** `/games/[gameId]/maxpreps`: coaches check and download one finished game's MaxPreps file. */
export default async function MaxPrepsGamePage({ params }: { params: { gameId: string } }): Promise<JSX.Element> {
  const { data: { user } } = await createServerClient().auth.getUser();
  if (!user) redirect('/login');
  if (!isUuid(params.gameId)) notFound();

  const result = await loadMaxPrepsGame(rosterServiceClient(), user.id, { gameId: params.gameId });
  if (!result.ok && result.code === 'not_found') notFound();
  if (!result.ok && result.code !== 'forbidden') throw new Error(result.error);

  return (
    <div className="p-8 max-w-3xl">
      <Link href={`/games/${params.gameId}`} className="text-sm text-brand-700 hover:underline">
        ← Back to the game
      </Link>
      <h1 className="text-2xl font-bold text-gray-900 mt-4 mb-1">Export to MaxPreps</h1>
      {!result.ok ? (
        <p className="text-gray-600 mt-4">{result.error}</p>
      ) : (
        <>
          <p className="text-gray-500 mb-6">
            {`vs ${result.data.opponentName ?? 'TBD'} · ${formatDate(result.data.scheduledAt, result.data.timeZone)}`}
          </p>
          <div className="space-y-6">
            <section className="bg-white border border-gray-200 rounded-xl p-5 space-y-4">
              {result.data.refusal ? (
                <p className="text-sm text-gray-700">{result.data.refusal}</p>
              ) : (
                <p className="text-sm text-gray-700">
                  {`Batting, fielding, pitching and pitch counts for ${result.data.playerCount} ${
                    result.data.playerCount === 1 ? 'player' : 'players'
                  }.`}
                </p>
              )}
              <LeftOutPlayers missingJersey={result.data.missingJersey} reassignedJerseys={result.data.reassignedJerseys} />
              {!result.data.refusal && (
                <DownloadButton href={`/api/games/${params.gameId}/export/maxpreps`}>
                  Download {MAXPREPS_FILE_NAME}
                </DownloadButton>
              )}
            </section>
            {!result.data.refusal && <UploadSteps />}
          </div>
          <p className="mt-6 text-sm">
            <Link href={`/teams/${result.data.teamId}/export/maxpreps`} className="text-brand-700 hover:underline">
              Export other games
            </Link>
          </p>
        </>
      )}
    </div>
  );
}
