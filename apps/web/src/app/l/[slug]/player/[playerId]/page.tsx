import { notFound, redirect } from 'next/navigation';
import type { Metadata } from 'next';
import { createServerClient } from '@/lib/supabase/server';
import { getPlayerMeta, getPlayerPageData } from '@/lib/league-home/player-load';
import { playerHref } from '@/lib/league-home/player-href';
import { PlayerCardTable } from './_components/PlayerCardTable';
import { PlayerBlocked } from './_components/PlayerBlocked';
import { CombinePlayersPanel } from './_components/CombinePlayersPanel';

export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: { slug: string; playerId: string };
}): Promise<Metadata> {
  const meta = await getPlayerMeta(params.slug, params.playerId);
  if (!meta) return { title: 'Player not found' };
  if (!meta.publicName) return { title: meta.leagueName, robots: { index: false, follow: false } };
  return {
    title: `${meta.publicName} — ${meta.leagueName}`,
    description: `${meta.publicName}'s statistics in ${meta.leagueName}.`,
    robots: meta.private ? { index: false, follow: false } : undefined,
  };
}

export default async function PlayerPage({
  params,
}: {
  params: { slug: string; playerId: string };
}): Promise<JSX.Element> {
  const auth = createServerClient();
  const {
    data: { user },
  } = await auth.auth.getUser();
  const data = await getPlayerPageData(params.slug, params.playerId, user?.id ?? null);

  if ('notFound' in data) notFound();
  if ('redirectTo' in data) redirect(playerHref(params.slug, data.redirectTo) ?? `/l/${params.slug}`);
  if ('blocked' in data) {
    return (
      <PlayerBlocked
        reason={data.blocked}
        leagueName={data.league.name}
        slug={data.slug}
        redirectTo={playerHref(data.slug, params.playerId) ?? `/l/${data.slug}`}
      />
    );
  }

  return (
    <main className={`league-scheme-${data.theme.colorScheme} mx-auto max-w-5xl space-y-8 p-4 md:p-8`}>
      <section className="rounded-2xl border border-app-border bg-app-surface p-5">
        <a href={`/l/${data.slug}`} className="text-sm font-medium text-app-fg-muted hover:text-app-fg">
          ← {data.league.name}
        </a>
        <h1 className="display mt-3 text-2xl font-bold text-app-fg">{data.player.name}</h1>
        {data.player.currentTeam ? (
          <p className="text-sm text-app-fg-muted">
            {data.player.currentTeam.href ? (
              <a href={data.player.currentTeam.href} className="hover:underline">
                {data.player.currentTeam.name}
              </a>
            ) : (
              data.player.currentTeam.name
            )}
          </p>
        ) : null}
      </section>
      {data.admin ? (
        <CombinePlayersPanel
          slug={data.slug}
          leagueId={data.admin.leagueId}
          playerId={params.playerId}
          playerName={data.player.name}
          merges={data.admin.merges}
        />
      ) : null}
      {data.batting ? (
        <section>
          <h2 className="display mb-3 text-xl font-bold">Batting</h2>
          <PlayerCardTable caption="Batting" table={data.batting} showLeagueColumn={data.showLeagueColumn} />
        </section>
      ) : null}
      {data.pitching ? (
        <section>
          <h2 className="display mb-3 text-xl font-bold">Pitching</h2>
          <PlayerCardTable
            caption="Pitching"
            table={data.pitching}
            showLeagueColumn={data.showLeagueColumn}
            footnote={data.eraFootnote}
          />
        </section>
      ) : null}
      {!data.batting && !data.pitching ? (
        <p className="text-sm text-app-fg-subtle">No stats recorded yet.</p>
      ) : null}
    </main>
  );
}
