import type { JSX, ReactNode } from 'react';
import type { AwardRecipient, AwardTeamRef } from '@baseball/shared';
import type { AwardTeamOption } from '@/lib/services/league-admin/league-awards';

export const primaryButton = 'rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50';
export const secondaryButton =
  'rounded-lg border border-gray-300 px-4 py-2 text-sm font-semibold text-gray-700 disabled:opacity-50';
export const smallButton = 'rounded border border-gray-300 px-2 py-1 text-xs text-gray-700 disabled:opacity-40';
export const textInput = 'w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 disabled:opacity-60';

/** Runs a server action; true when it worked (the page then refreshes), false when it showed an error. */
export type PerformAction = (action: () => Promise<string | null>) => Promise<boolean>;

export function teamKey(ref: AwardTeamRef | null): string {
  if (!ref) return '';
  return ref.kind === 'team' ? `team:${ref.teamId}` : `opponent:${ref.opponentTeamId}`;
}

export function teamFromKey(teams: AwardTeamOption[], key: string): AwardTeamOption | undefined {
  return teams.find((t) => teamKey(t.ref) === key);
}

export function Card({
  title,
  subtitle,
  badge,
  children,
}: {
  title: string;
  subtitle?: string;
  badge?: ReactNode;
  children: ReactNode;
}): JSX.Element {
  return (
    <section className="space-y-3 rounded-lg border border-gray-200 bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-lg font-bold text-gray-900">{title}</h2>
          {subtitle ? <p className="text-sm text-gray-600">{subtitle}</p> : null}
        </div>
        {badge}
      </div>
      {children}
    </section>
  );
}

export function RecipientBadge({ recipient }: { recipient: AwardRecipient }): JSX.Element {
  return (
    <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs font-semibold text-gray-600">
      {recipient === 'team' ? 'Team award' : 'Player award'}
    </span>
  );
}

/** A team select grouped as the spec asks: teams in the league, then past teams. */
export function TeamOptions({ teams }: { teams: AwardTeamOption[] }): JSX.Element {
  const league = teams.filter((t) => t.group === 'league');
  const past = teams.filter((t) => t.group === 'past');
  return (
    <>
      <option value="">Choose a team…</option>
      {league.length > 0 ? (
        <optgroup label="Teams in the league">
          {league.map((t) => (
            <option key={teamKey(t.ref)} value={teamKey(t.ref)}>
              {t.name}
            </option>
          ))}
        </optgroup>
      ) : null}
      {past.length > 0 ? (
        <optgroup label="Past teams">
          {past.map((t) => (
            <option key={teamKey(t.ref)} value={teamKey(t.ref)}>
              {t.name}
            </option>
          ))}
        </optgroup>
      ) : null}
    </>
  );
}
