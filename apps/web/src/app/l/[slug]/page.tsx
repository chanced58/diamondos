import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { createServerClient } from '@/lib/supabase/server';
import { getActiveTeam } from '@/lib/active-team';
import { getLeagueHomeData, getLeagueMeta } from '@/lib/league-home/load';
import { teamIdByName } from '@/lib/league-home/team-load';
import { leagueStatsHref } from '@/lib/league-home/stats-href';
import { Hero } from './_components/Hero';
import { StandingsTable } from './_components/StandingsTable';
import { LeadersSection } from './_components/LeadersSection';
import { RecentUpcoming } from './_components/RecentUpcoming';
import { Spotlights } from './_components/Spotlights';
import { SeasonSelect } from './_components/SeasonSelect';
import { NotStartedNote, notStartedNoteAfter } from './_components/NotStartedNote';
import { LeagueFooter } from './_components/LeagueFooter';
import { Announcements } from './_components/Announcements';
import { Sponsors } from './_components/Sponsors';
import { TeamsSection } from './_components/TeamsSection';
import { AwardsSection } from './_components/AwardsSection';
import { PromotionRefresh } from './_components/PromotionRefresh';
import { withPromotionBlocks } from '@baseball/shared';
import { defaultSeason, type SeasonOption } from '@/lib/league-home/season-view';
import { SignedInOnlyNotice } from './_components/SignedInOnlyNotice';
import { RegisterBanner } from '@/components/registration/RegisterBanner';

export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: { slug: string };
}): Promise<Metadata> {
  // Lightweight lookup — metadata only needs identity/visibility, not the full
  // standings/leaderboard payload the page assembles.
  const auth = createServerClient();
  const {
    data: { user },
  } = await auth.auth.getUser();
  const meta = await getLeagueMeta(params.slug);
  if (!meta) return { title: 'League not found' };
  const isPrivate = meta.visibility === 'signed_in';
  if (isPrivate && !user) return { title: meta.name, robots: { index: false, follow: false } };
  return {
    title: `${meta.name} — Standings & Leaders`,
    description: `${meta.name} standings, statistical leaders, and recent results.`,
    robots: isPrivate ? { index: false, follow: false } : undefined,
  };
}

export default async function LeagueHomePage({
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
  // Authenticated viewers get their active team marked across the leaderboards.
  const activeTeam = user ? await getActiveTeam(auth, user.id) : null;
  const data = await getLeagueHomeData(
    params.slug,
    !!user,
    searchParams.season,
    activeTeam ? { id: activeTeam.id, name: activeTeam.name } : null,
  );

  if ('notFound' in data) notFound();
  if ('blocked' in data) {
    return <SignedInOnlyNotice leagueName={data.league.name} loginHref={`/login?redirectTo=/l/${params.slug}`} />;
  }

  const enabled = new Set(data.theme.sections.filter((s) => s.enabled).map((s) => s.id));
  // Custom boards live under the Special tab — but only when the league enabled
  // the customLeaders section. The season switcher lives in the hero; fall back to
  // the standings heading only when the hero section is disabled.
  const special = [
    ...data.defaultBoards.special,
    ...(enabled.has('customLeaders') ? data.customBoards : []),
  ];
  const showSeasonFallback = !enabled.has('hero');
  const teamIds = teamIdByName(data.standings);
  const leagueOwnedIds = new Set(data.leagueOwnedIds);
  const statsHref = leagueStatsHref(params.slug, data.season);
  // Team links name the season only when it isn't the one a team page opens on.
  const linkSeason = data.season === defaultSeason(data.seasonOptions) ? undefined : data.season;

  const sectionNode = (id: string): JSX.Element | null => {
    switch (id) {
      case 'hero':
        return (
          <Hero
            key="hero"
            name={data.league.name}
            logoUrl={data.league.logoUrl}
            theme={data.theme}
            counters={{ teams: data.counters.teams, games: data.counters.games, season: data.season }}
            seasons={data.seasonOptions}
            activeSeason={data.season}
            slug={params.slug}
            updatedAt={data.updatedAt}
          />
        );
      case 'standings': {
        const hasDivisions = data.divisions.length > 0;
        return (
          <section key="standings">
            <SectionHeading
              title="Standings"
              seasons={showSeasonFallback ? data.seasonOptions : []}
              active={data.season}
              slug={params.slug}
            />
            {hasDivisions ? (
              <div className="space-y-6">
                <div className="space-y-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-app-fg-muted">League</h3>
                  <StandingsTable rows={data.standings} slug={params.slug} season={linkSeason} leagueOwnedIds={leagueOwnedIds} />
                </div>
                {data.divisions.map((div) => (
                  <div key={div.id} className="space-y-2">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-app-fg-muted">
                      {div.name}
                    </h3>
                    <StandingsTable rows={div.rows} slug={params.slug} season={linkSeason} leagueOwnedIds={leagueOwnedIds} />
                  </div>
                ))}
              </div>
            ) : (
              <StandingsTable rows={data.standings} slug={params.slug} season={linkSeason} leagueOwnedIds={leagueOwnedIds} />
            )}
            <div className="mt-3 flex justify-end gap-4">
              {data.hasHistory && (
                <a
                  href={`/l/${params.slug}/history`}
                  className="text-sm font-semibold text-app-fg-muted hover:text-app-fg"
                >
                  League history →
                </a>
              )}
              <a href={statsHref} className="text-sm font-semibold text-app-fg-muted hover:text-app-fg">
                Full league stats →
              </a>
            </div>
          </section>
        );
      }
      case 'awards':
        return <AwardsSection key="awards" slug={params.slug} awards={data.awards} />;
      case 'spotlights':
        return <Spotlights key="spotlights" items={data.spotlights} slug={params.slug} season={linkSeason} teamIdByName={teamIds} />;
      case 'leaders':
        return (
          <LeadersSection
            key="leaders"
            boards={{
              batting: data.defaultBoards.batting,
              pitching: data.defaultBoards.pitching,
              team: data.defaultBoards.team,
              special,
            }}
            slug={params.slug}
            season={linkSeason}
            statsHref={statsHref}
          />
        );
      case 'announcements':
        return <Announcements key="announcements" block={data.announcements} />;
      case 'sponsors':
        return <Sponsors key="sponsors" block={data.sponsorAds} />;
      case 'customLeaders':
        // Custom boards are surfaced inside the Special tab of the Leaders section.
        return null;
      case 'recent':
        // An imported season has no games in InningLink to show.
        if (data.isImported) return null;
        return (
          <section key="recent">
            <h2 className="display mb-3 text-xl font-bold">Around the League</h2>
            <RecentUpcoming
              recent={data.recent}
              upcoming={data.upcoming}
              leagueGames={data.leagueGames}
              slug={params.slug}
              season={linkSeason}
            />
          </section>
        );
      default:
        return null;
    }
  };

  return (
    <main className={`league-scheme-${data.theme.colorScheme} mx-auto max-w-5xl space-y-8 p-4 md:p-8`}>
      {data.registerSeasonName ? (
        <RegisterBanner
          href={data.organization ? `/o/${data.organization.slug}/register` : `/l/${params.slug}/register`}
          seasonName={data.registerSeasonName}
        />
      ) : null}
      {(() => {
        const sections = data.theme.sections.filter((s) => s.enabled);
        const note = data.notStarted ? (
          <NotStartedNote key="not-started" slug={params.slug} season={data.season} latestPlayed={data.notStarted.latestPlayed} />
        ) : null;
        // The note follows the standings (else the hero), or leads the page when neither shows.
        const after = notStartedNoteAfter(sections.map((s) => s.id));
        // Announcements and sponsors sit at fixed spots among the sections (withPromotionBlocks).
        const nodes = withPromotionBlocks(sections.map((s) => s.id)).flatMap((id) =>
          note && id === after ? [sectionNode(id), note] : [sectionNode(id)],
        );
        return note && after === null ? [note, ...nodes] : nodes;
      })()}
      <TeamsSection slug={params.slug} season={linkSeason} teams={data.teams} divisions={data.teamDivisions} />
      <PromotionRefresh changeAt={data.promotionsChangeAt} />
      <LeagueFooter
        slug={params.slug}
        statsHref={statsHref}
        hasHistory={data.hasHistory}
        hasAwards={data.hasAwards}
        organization={data.organization}
      />
    </main>
  );
}

function SectionHeading({
  title,
  seasons,
  active,
  slug,
}: {
  title: string;
  seasons: SeasonOption[];
  active: string;
  slug: string;
}): JSX.Element {
  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <h2 className="display text-xl font-bold">{title}</h2>
      <SeasonSelect action={`/l/${slug}`} options={seasons} active={active} tone="surface" />
    </div>
  );
}
