import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { createServerClient } from '@/lib/supabase/server';
import { getLeagueMeta } from '@/lib/league-home/load';
import { getLeagueAwardsData } from '@/lib/league-home/awards-load';
import { SignedInOnlyNotice } from '../_components/SignedInOnlyNotice';
import { AwardTeamName, AwardWinnerName } from '../_components/AwardsSection';
import { AwardHistoryTable, type AwardHistoryRow } from './_components/AwardHistoryTable';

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
    title: `Champions & Awards — ${meta.name}`,
    description: `${meta.name} league champions and award winners by season.`,
    robots: isPrivate ? { index: false, follow: false } : undefined,
  };
}

/** Every season's League Champion and every award's winners. */
export default async function LeagueAwardsPage({ params }: { params: { slug: string } }): Promise<JSX.Element> {
  const auth = createServerClient();
  const {
    data: { user },
  } = await auth.auth.getUser();
  const data = await getLeagueAwardsData(params.slug, Boolean(user));

  if ('notFound' in data) notFound();
  if ('blocked' in data) {
    const target = `/l/${params.slug}/awards`;
    return <SignedInOnlyNotice leagueName={data.league.name} loginHref={`/login?redirectTo=${encodeURIComponent(target)}`} />;
  }

  const { slug } = params;
  const { seasons, awards } = data.awards;
  const championRows: AwardHistoryRow[] = seasons.flatMap((block) =>
    block.champion
      ? [
          {
            season: block.season,
            entries: [
              {
                key: block.season,
                main: (
                  <AwardTeamName
                    slug={slug}
                    name={block.champion.teamName}
                    teamId={block.champion.teamId}
                    season={block.season}
                  />
                ),
                sub: block.champion.note || null,
              },
            ],
          },
        ]
      : [],
  );

  return (
    <main className={`league-scheme-${data.colorScheme} mx-auto max-w-5xl space-y-8 p-4 md:p-8`}>
      <header className="space-y-3">
        <a href={`/l/${slug}`} className="text-sm font-semibold text-app-fg-muted hover:text-app-fg">
          ← {data.league.name}
        </a>
        <h1 className="display text-2xl font-bold">
          {data.league.name}
          <span className="text-app-fg-muted"> · Champions &amp; Awards</span>
        </h1>
      </header>

      {seasons.length === 0 ? (
        <p className="text-sm text-app-fg-subtle">No champions or awards yet.</p>
      ) : (
        <>
          {championRows.length > 0 ? (
            <section>
              <h2 className="display mb-3 text-xl font-bold">League Champions</h2>
              <AwardHistoryTable rows={championRows} winnerHeading="Champion" />
            </section>
          ) : null}

          {awards.map((award) => {
            const rows: AwardHistoryRow[] = seasons.flatMap((block) => {
              const winners = block.awards.find((a) => a.id === award.id)?.winners ?? [];
              if (winners.length === 0) return [];
              return [
                {
                  season: block.season,
                  entries: winners.map((w) => {
                    const team =
                      award.recipient === 'player' ? (
                        <AwardTeamName slug={slug} name={w.teamName} teamId={w.teamId} season={block.season} />
                      ) : null;
                    const sub =
                      team && w.note ? (
                        <>
                          {team} · {w.note}
                        </>
                      ) : (
                        (team ?? w.note) || null
                      );
                    return {
                      key: w.id,
                      main: <AwardWinnerName slug={slug} winner={w} recipient={award.recipient} season={block.season} />,
                      sub,
                    };
                  }),
                },
              ];
            });
            if (rows.length === 0) return null;
            return (
              <section key={award.id}>
                <h2 className="display text-xl font-bold">{award.name}</h2>
                {award.description ? (
                  <p className="mb-3 text-sm text-app-fg-muted">{award.description}</p>
                ) : (
                  <div className="mb-3" />
                )}
                <AwardHistoryTable rows={rows} winnerHeading={award.recipient === 'team' ? 'Team' : 'Player'} />
              </section>
            );
          })}
        </>
      )}
    </main>
  );
}
