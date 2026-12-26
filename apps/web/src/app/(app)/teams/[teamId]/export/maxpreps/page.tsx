import type { JSX } from 'react';
import { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { formatDate } from '@baseball/shared';
import { DownloadButton } from '@/components/maxpreps/DownloadButton';
import { LeftOutPlayers } from '@/components/maxpreps/LeftOutPlayers';
import { UploadSteps } from '@/components/maxpreps/UploadSteps';
import { isUuid, rosterServiceClient, type SearchParams } from '@/lib/roster/roster-entry-pages';
import { loadMaxPrepsSeason, type MaxPrepsGame, type MaxPrepsSeason } from '@/lib/services/games/maxpreps-export';
import { createServerClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Export to MaxPreps' };
export const dynamic = 'force-dynamic';

/** `/teams/[teamId]/export/maxpreps[?seasonId=]`: coaches download a season's finished games for MaxPreps. */
export default async function MaxPrepsSeasonPage({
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

  const requested = typeof searchParams.seasonId === 'string' && isUuid(searchParams.seasonId) ? searchParams.seasonId : undefined;
  const result = await loadMaxPrepsSeason(rosterServiceClient(), user.id, { teamId, seasonId: requested });
  if (!result.ok && result.code === 'not_found') notFound();
  if (!result.ok && result.code !== 'forbidden') throw new Error(result.error);

  return (
    <div className="p-8 max-w-3xl">
      <Link href={`/teams/${teamId}/admin/import-export`} className="text-sm text-brand-700 hover:underline">
        ← Back to Import &amp; Export
      </Link>
      <h1 className="text-2xl font-bold text-gray-900 mt-4 mb-1">Export to MaxPreps</h1>
      {result.ok ? <Season teamId={teamId} season={result.data} /> : <p className="text-gray-600 mt-4">{result.error}</p>}
    </div>
  );
}

function Season({ teamId, season }: { teamId: string; season: MaxPrepsSeason }): JSX.Element {
  const { seasons, seasonId, games } = season;
  const exportable = games.filter((game) => game.refusal === null);
  const leftOut = games.length - exportable.length;

  return (
    <>
      <p className="text-gray-500 mb-6">MaxPreps imports one game at a time, so each finished game has its own file.</p>
      <div className="space-y-6">
        {seasons.length > 1 && seasonId && (
          <form method="get" className="flex items-end gap-2">
            <label className="text-sm font-medium text-gray-700">
              Season
              <select
                name="seasonId"
                defaultValue={seasonId}
                className="mt-1 block border border-gray-300 rounded-lg px-3 py-2 text-sm bg-white text-gray-900"
              >
                {seasons.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
              </select>
            </label>
            <button
              type="submit"
              className="text-sm font-medium border border-gray-200 bg-white text-gray-700 hover:bg-gray-50 px-4 py-2 rounded-lg transition-colors"
            >
              Show
            </button>
          </form>
        )}

        {games.length === 0 ? (
          <p className="text-gray-600">No finished games in this season yet.</p>
        ) : (
          <section className="bg-white border border-gray-200 rounded-xl">
            {exportable.length > 1 && (
              <div className="p-5 border-b border-gray-200">
                <DownloadButton
                  href={`/api/teams/${teamId}/export/maxpreps${seasonId ? `?seasonId=${seasonId}` : ''}`}
                >
                  {`Download all ${exportable.length} games`}
                </DownloadButton>
                <p className="mt-2 text-sm text-gray-500">
                  {`A ZIP with a folder for each game.${
                    leftOut > 0 ? ` ${leftOut} ${leftOut === 1 ? 'game is' : 'games are'} left out, for the reasons below.` : ''
                  }`}
                </p>
              </div>
            )}
            <ul className="divide-y divide-gray-100">
              {games.map((game) => <GameRow key={game.gameId} game={game} />)}
            </ul>
          </section>
        )}
        {exportable.length > 0 && <UploadSteps />}
      </div>
    </>
  );
}

function GameRow({ game }: { game: MaxPrepsGame }): JSX.Element {
  const title = `vs ${game.opponentName ?? 'TBD'}`;
  const date = formatDate(game.scheduledAt, game.timeZone);
  return (
    <li className="p-5 space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-medium text-gray-900">{title}</p>
          <p className="text-sm text-gray-500">{date}</p>
        </div>
        {!game.refusal && (
          <DownloadButton
            secondary
            href={`/api/games/${game.gameId}/export/maxpreps`}
            label={`Download ${title}, ${date}`}
          >
            Download
          </DownloadButton>
        )}
      </div>
      {game.refusal && <p className="text-sm text-gray-600">{game.refusal}</p>}
      <LeftOutPlayers missingJersey={game.missingJersey} reassignedJerseys={game.reassignedJerseys} />
    </li>
  );
}
