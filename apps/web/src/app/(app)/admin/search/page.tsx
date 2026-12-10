import type { JSX } from 'react';
import { Metadata } from 'next';
import Link from 'next/link';
import { SEARCH_ENTITY_TYPES, type SearchEntityType } from '@baseball/shared';
import { AdminBreadcrumbs } from '@/components/admin/AdminBreadcrumbs';
import { SEARCH_PAGE_SIZE, searchCustomers, type CustomerRow } from '@/lib/services/plan-features/customer-search';
import { describePlayerPro } from '@/lib/player-pro-label';
import { pageData, platformAdminSession } from '../platform-admin-page';

export const metadata: Metadata = { title: 'Find a customer — Platform Admin' };
export const dynamic = 'force-dynamic';

const MIN_QUERY_LENGTH = 2;
const CHIPS: ReadonlyArray<{ type: SearchEntityType | 'all'; label: string }> = [
  { type: 'all', label: 'All' },
  { type: 'player', label: 'Players' },
  { type: 'coach', label: 'Coaches' },
  { type: 'team', label: 'Teams' },
  { type: 'league', label: 'Leagues' },
  { type: 'organization', label: 'Organizations' },
];
const TYPE_TAGS: Record<SearchEntityType, string> = {
  player: 'Player',
  coach: 'Coach',
  team: 'Team',
  league: 'League',
  organization: 'Org',
};

function capitalize(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function searchHref(query: string, type: string, page: number): string {
  const params = new URLSearchParams({ q: query });
  if (type !== 'all') params.set('type', type);
  if (page > 0) params.set('page', String(page));
  return `/admin/search?${params.toString()}`;
}

function planText(row: CustomerRow): string | null {
  if (row.playerPro) return `Player Pro: ${describePlayerPro(row.playerPro)}`;
  if (!row.plan) return null;
  return [capitalize(row.plan.tier), row.plan.status, row.plan.sourceLabel].filter(Boolean).join(' · ');
}

function ResultRow({ row }: { row: CustomerRow }): JSX.Element {
  const detail = planText(row);
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 border-t border-gray-100 first:border-0">
      <span className="text-xs font-semibold bg-gray-100 text-gray-700 px-2 py-0.5 rounded-full w-20 text-center">
        {TYPE_TAGS[row.entityType]}
      </span>
      <div className="min-w-[12rem] flex-1">
        <p className="font-medium text-gray-900">{row.name}</p>
        {row.subtitle && <p className="text-xs text-gray-500">{row.subtitle}</p>}
        {row.coachTeams && (
          <p className="text-xs text-gray-500">
            {row.coachTeams.length === 0
              ? 'No active teams'
              : `Coaches ${row.coachTeams.length} ${row.coachTeams.length === 1 ? 'team' : 'teams'}: ${row.coachTeams
                  .map((team) => `${team.name} (${capitalize(team.tier)})`)
                  .join(', ')}`}
          </p>
        )}
      </div>
      {detail && <p className="text-sm text-gray-700">{detail}</p>}
      {row.entityType !== 'coach' && (
        <p className="text-xs text-gray-500 w-24">
          {row.overrideCount > 0 ? `${row.overrideCount} ${row.overrideCount === 1 ? 'override' : 'overrides'}` : '—'}
        </p>
      )}
      <Link href={row.href} className="text-sm text-brand-700 hover:underline" aria-label={`Features for ${row.name}`}>
        Features →
      </Link>
    </li>
  );
}

export default async function PlatformAdminSearchPage({
  searchParams,
}: {
  searchParams: { q?: string; type?: string; page?: string };
}): Promise<JSX.Element> {
  const query = (searchParams.q ?? '').trim();
  const type = (SEARCH_ENTITY_TYPES as readonly string[]).includes(searchParams.type ?? '') ? searchParams.type! : 'all';
  const parsedPage = Number.parseInt(searchParams.page ?? '0', 10);
  const page = Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 0;

  const { db, userId } = await platformAdminSession();
  const result =
    query.length >= MIN_QUERY_LENGTH
      ? pageData(
          await searchCustomers(db, userId, {
            query,
            types: type === 'all' ? [...SEARCH_ENTITY_TYPES] : [type],
            page,
          }),
          'the search',
        )
      : null;
  const lastPage = result ? Math.max(0, Math.ceil(result.total / SEARCH_PAGE_SIZE) - 1) : 0;

  return (
    <div className="p-8 max-w-5xl">
      <AdminBreadcrumbs items={[{ label: 'Find a customer' }]} />
      <h1 className="text-2xl font-bold text-gray-900 mb-1">Find a customer</h1>
      <p className="text-gray-500 mb-6">Search players, coaches, teams, leagues and organizations by name, email, handle or slug.</p>

      <form method="get" action="/admin/search" className="flex gap-2 mb-3">
        <input
          type="search"
          name="q"
          defaultValue={query}
          aria-label="Search"
          placeholder="Name, email, handle or slug"
          className="flex-1 border border-gray-300 rounded-lg px-3 py-2 text-sm bg-white text-gray-900"
        />
        {type !== 'all' && <input type="hidden" name="type" value={type} />}
        <button type="submit" className="bg-brand-700 text-white text-sm font-semibold px-4 py-2 rounded-lg hover:bg-brand-800 transition-colors">
          Search
        </button>
      </form>

      <div className="flex flex-wrap gap-2 mb-6">
        {CHIPS.map((chip) => (
          <Link
            key={chip.type}
            href={searchHref(query, chip.type, 0)}
            aria-current={chip.type === type ? 'true' : undefined}
            className={`text-sm px-3 py-1 rounded-full border ${
              chip.type === type
                ? 'bg-brand-700 text-white border-brand-700'
                : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50'
            }`}
          >
            {chip.label}
          </Link>
        ))}
      </div>

      {!result ? (
        <p className="text-gray-500 text-sm">Type at least {MIN_QUERY_LENGTH} characters to search.</p>
      ) : result.rows.length === 0 ? (
        <p className="text-gray-500 text-sm">No customers match &ldquo;{query}&rdquo;.</p>
      ) : (
        <>
          <p className="text-xs text-gray-500 mb-2">
            {result.total} {result.total === 1 ? 'match' : 'matches'}
          </p>
          <ul className="bg-white border border-gray-200 rounded-xl">
            {result.rows.map((row) => (
              <ResultRow key={`${row.entityType}:${row.entityId}`} row={row} />
            ))}
          </ul>
          <div className="flex justify-between mt-4 text-sm">
            {page > 0 ? (
              <Link href={searchHref(query, type, Math.min(page - 1, lastPage))} className="text-brand-700 hover:underline">
                ← Previous
              </Link>
            ) : (
              <span />
            )}
            {page < lastPage && (
              <Link href={searchHref(query, type, page + 1)} className="text-brand-700 hover:underline">
                Next →
              </Link>
            )}
          </div>
        </>
      )}
    </div>
  );
}
