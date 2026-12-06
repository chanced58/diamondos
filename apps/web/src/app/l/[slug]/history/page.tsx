import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { createServerClient } from '@/lib/supabase/server';
import { getLeagueMeta } from '@/lib/league-home/load';
import { getLeagueHistoryData } from '@/lib/league-home/history-load';
import { GameList } from './_components/GameList';
import { HistorySeasonPicker } from './_components/HistorySeasonPicker';
import { HistoryStandingsTable } from './_components/HistoryStandingsTable';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: { slug: string } }): Promise<Metadata> {
  const auth = createServerClient();
  const {
    data: { user },
  } = await auth.auth.getUser();
  const meta = await getLeagueMeta(params.slug);
  if (!meta) return { title: 'League not found' };
  const isPrivate = meta.visibility === 'signed_in';
  if (isPrivate && !user) return { title: meta.name, robots: { index: false, follow: false } };
  return {
    title: `${meta.name} — History`,
    description: `${meta.name} past seasons: standings, results and playoffs.`,
    robots: isPrivate ? { index: false, follow: false } : undefined,
  };
}

export default async function LeagueHistoryPage({
  params,
  searchParams,
}: {
  params: { slug: string };
  searchParams: { season?: string };
}): Promise<JSX.Element> {
  const auth = createServerClient();
  const {
    data: { user },
  } = await auth.auth.getUser();
  const data = await getLeagueHistoryData(params.slug, Boolean(user), searchParams.season);

  if ('notFound' in data) notFound();
  if ('blocked' in data) {
    const target = searchParams.season
      ? `/l/${params.slug}/history?season=${encodeURIComponent(searchParams.season)}`
      : `/l/${params.slug}/history`;
    return (
      <main className="mx-auto max-w-md p-12 text-center">
        <h1 className="text-2xl font-bold">{data.league.name}</h1>
        <p className="mt-2 text-slate-600">This league is visible to signed-in users only.</p>
        <a
          href={`/login?redirectTo=${encodeURIComponent(target)}`}
          className="mt-4 inline-block rounded bg-slate-900 px-4 py-2 text-white"
        >
          Sign in
        </a>
      </main>
    );
  }

  const { season } = data;
  return (
    <main className={`league-scheme-${data.colorScheme} mx-auto max-w-5xl space-y-8 p-4 md:p-8`}>
      <header className="space-y-3">
        <a href={`/l/${params.slug}`} className="text-sm font-semibold text-app-fg-muted hover:text-app-fg">
          ← {data.league.name}
        </a>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="display text-2xl font-bold">
            History{season ? <span className="text-app-fg-muted"> · {season.label}</span> : null}
          </h1>
          {season && <HistorySeasonPicker slug={params.slug} seasons={data.seasons} active={season.key} />}
        </div>
      </header>

      {!season ? (
        <p className="text-sm text-app-fg-subtle">No history has been imported for this league yet.</p>
      ) : (
        <>
          <section>
            <h2 className="display mb-3 text-xl font-bold">Standings</h2>
            <HistoryStandingsTable rows={data.standings} />
          </section>

          {data.regularSeason.length > 0 && (
            <section>
              <h2 className="display mb-3 text-xl font-bold">Regular season</h2>
              <GameList games={data.regularSeason} />
            </section>
          )}

          {data.playoffs.map((group) => (
            <section key={group.round}>
              <h2 className="display mb-3 text-xl font-bold">
                {group.round === 'Playoffs' ? 'Playoffs' : `Playoffs — ${group.round}`}
              </h2>
              <GameList games={group.games} />
            </section>
          ))}
        </>
      )}
    </main>
  );
}
