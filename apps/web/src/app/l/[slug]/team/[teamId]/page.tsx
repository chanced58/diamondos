import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { createServerClient } from '@/lib/supabase/server';
import { getTeamStatPageData, getTeamMeta, teamHref, teamPageHasContent } from '@/lib/league-home/team-load';
import { TeamHero } from './_components/TeamHero';
import { TeamStatPanel } from './_components/TeamStatPanel';
import { TeamBattingTable } from './_components/TeamBattingTable';
import { TeamPitchingTable } from './_components/TeamPitchingTable';
import { Sponsors } from '../../_components/Sponsors';
import { PromotionRefresh } from '../../_components/PromotionRefresh';
import { SignedInOnlyNotice } from '../../_components/SignedInOnlyNotice';

export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: { slug: string; teamId: string };
}): Promise<Metadata> {
  const auth = createServerClient();
  const {
    data: { user },
  } = await auth.auth.getUser();
  const meta = await getTeamMeta(params.slug, params.teamId);
  if (!meta) return { title: 'Team not found' };
  const isPrivate = meta.visibility === 'signed_in';
  if (isPrivate && !user) return { title: meta.leagueName, robots: { index: false, follow: false } };
  return {
    title: `${meta.teamName} — ${meta.leagueName}`,
    description: `${meta.teamName} record and player statistics in ${meta.leagueName}.`,
    robots: isPrivate ? { index: false, follow: false } : undefined,
  };
}

export default async function TeamStatPage({
  params,
  searchParams,
}: {
  params: { slug: string; teamId: string };
  searchParams: { season?: string };
}): Promise<JSX.Element> {
  const auth = createServerClient();
  const {
    data: { user },
  } = await auth.auth.getUser();
  const data = await getTeamStatPageData(params.slug, params.teamId, !!user, searchParams.season);

  if ('notFound' in data) notFound();
  if ('blocked' in data) {
    // Preserve the season context and URL-encode the whole target so reserved
    // characters in the slug/season can't break the redirect query.
    const target = teamHref(data.slug, params.teamId, searchParams.season);
    return <SignedInOnlyNotice leagueName={data.league.name} loginHref={`/login?redirectTo=${encodeURIComponent(target)}`} />;
  }

  const hasContent = teamPageHasContent(data.hasGames, data.players.length);
  const showStatPanel = data.statsShown && data.teamStats.length > 0;
  const showBatting = data.statsShown && data.players.length > 0;
  const showPitching = data.statsShown && data.players.some((p) => p.pitched);

  return (
    <main className={`league-scheme-${data.theme.colorScheme} mx-auto max-w-5xl space-y-8 p-4 md:p-8`}>
      <TeamHero
        slug={data.slug}
        season={data.season}
        leagueName={data.league.name}
        team={data.team}
        record={data.record}
        rank={data.rank}
        divisionName={data.divisionName}
      />
      {!hasContent ? <p className="text-sm text-app-fg-muted">No games this season</p> : null}
      {/* Sponsors follow the stat panel when it shows, else the hero (and the empty note). */}
      {!showStatPanel ? <Sponsors block={data.sponsorAds} /> : null}
      {showStatPanel ? (
        <>
          <TeamStatPanel stats={data.teamStats} />
          <Sponsors block={data.sponsorAds} />
        </>
      ) : null}
      {showBatting ? (
        <section>
          <h2 className="display mb-3 text-xl font-bold">Batting</h2>
          <TeamBattingTable slug={data.slug} players={data.players} />
        </section>
      ) : null}
      {showPitching ? (
        <section>
          <h2 className="display mb-3 text-xl font-bold">Pitching</h2>
          <TeamPitchingTable slug={data.slug} players={data.players} />
        </section>
      ) : null}
      <PromotionRefresh changeAt={data.promotionsChangeAt} />
    </main>
  );
}
