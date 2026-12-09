import type { JSX } from 'react';
import type { AwardRecipient } from '@baseball/shared';
import type { PublicAwardSeasonBlock, PublicAwardWinner } from '@/lib/league-home/awards-public';
import { playerHref } from '@/lib/league-home/player-href';
import { teamHref } from '@/lib/league-home/team-href';

/** A team name, linked to its team page when it is an app team that still exists. */
export function AwardTeamName({
  slug,
  name,
  teamId,
  season,
}: {
  slug: string;
  name: string;
  teamId: string | null;
  season: string;
}): JSX.Element {
  if (!teamId) return <>{name}</>;
  return (
    <a href={teamHref(slug, teamId, season)} className="hover:underline">
      {name}
    </a>
  );
}

/** A winner's name: the player (linked when allowed) or the team. */
export function AwardWinnerName({
  slug,
  winner,
  recipient,
  season,
}: {
  slug: string;
  winner: PublicAwardWinner;
  recipient: AwardRecipient;
  season: string;
}): JSX.Element {
  if (recipient === 'team') return <AwardTeamName slug={slug} name={winner.teamName} teamId={winner.teamId} season={season} />;
  const href = winner.playerId ? playerHref(slug, winner.playerId) : null;
  if (!href) return <>{winner.name}</>;
  return (
    <a href={href} className="hover:underline">
      {winner.name}
    </a>
  );
}

/** The league home's Champions & Awards section: one season's champion and award winners. */
export function AwardsSection({
  slug,
  awards,
}: {
  slug: string;
  awards: { block: PublicAwardSeasonBlock; isFallback: boolean } | null;
}): JSX.Element | null {
  if (!awards) return null;
  const { block } = awards;
  return (
    <section aria-labelledby="awards-heading">
      <h2 id="awards-heading" className="display mb-3 text-xl font-bold">
        Champions &amp; Awards
      </h2>
      <div className="space-y-4">
        {block.champion ? (
          <div className="flex gap-4 rounded-xl border border-turf-200 bg-turf-50 p-5">
            <span aria-hidden className="grid h-12 w-12 shrink-0 place-items-center rounded-lg bg-turf-600 text-white">
              <TrophyIcon />
            </span>
            <div className="min-w-0">
              <p className="text-xs font-semibold uppercase tracking-wide text-turf-800">
                {block.season} League Champion
              </p>
              <p className="display text-2xl font-bold text-app-fg">
                <AwardTeamName
                  slug={slug}
                  name={block.champion.teamName}
                  teamId={block.champion.teamId}
                  season={block.season}
                />
              </p>
              {block.champion.note ? <p className="mt-0.5 text-sm text-app-fg">{block.champion.note}</p> : null}
            </div>
          </div>
        ) : (
          <p className="text-xs font-semibold uppercase tracking-wide text-app-fg-muted">{block.season}</p>
        )}
        {block.awards.length > 0 ? (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {block.awards.map((award) => (
              <div key={award.id} className="flex gap-3 rounded-xl border border-clay-200 bg-clay-50 p-4">
                <span aria-hidden className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-clay-500 text-white">
                  {award.recipient === 'team' ? <TrophyIcon /> : <MedalIcon />}
                </span>
                <div className="min-w-0 space-y-1">
                  <p className="text-xs font-semibold uppercase tracking-wide text-clay-700">{award.name}</p>
                  {award.winners.map((w) => (
                    <div key={w.id}>
                      <p className="text-lg font-bold leading-tight text-app-fg">
                        <AwardWinnerName slug={slug} winner={w} recipient={award.recipient} season={block.season} />
                      </p>
                      {award.recipient === 'player' ? (
                        <p className="text-sm text-app-fg-muted">
                          <AwardTeamName slug={slug} name={w.teamName} teamId={w.teamId} season={block.season} />
                        </p>
                      ) : null}
                      {w.note ? <p className="text-sm text-app-fg">{w.note}</p> : null}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        ) : null}
      </div>
      <div className="mt-3 flex justify-end">
        <a href={`/l/${slug}/awards`} className="text-sm font-semibold text-app-fg-muted hover:text-app-fg">
          All champions &amp; awards →
        </a>
      </div>
    </section>
  );
}

function TrophyIcon(): JSX.Element {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2">
      <path
        d="M7 4h10v4a5 5 0 01-10 0V4zM5 5H3v1a3 3 0 003 3M19 5h2v1a3 3 0 01-3 3M9 17h6M10 21h4M12 13v4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function MedalIcon(): JSX.Element {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2">
      <circle cx="12" cy="15" r="5" />
      <path d="M8.5 11L6 3h4l2 5 2-5h4l-2.5 8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
