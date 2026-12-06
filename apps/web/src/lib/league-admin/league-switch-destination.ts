/**
 * Where the league switcher sends the user after switching leagues.
 *
 * League admin pages read `?leagueId=` before the remembered league, so
 * refreshing one would keep showing the old league. List pages keep their
 * path with the new league; a page about one record of the old league goes
 * to its section's list; the setup wizard goes to League Admin (which sends
 * an unfinished league back to setup). Returns null everywhere else: those
 * pages follow the remembered league, so a refresh is enough.
 */

const LEAGUE_ADMIN = '/league/admin';

const LIST_PAGES = new Set([
  LEAGUE_ADMIN,
  `${LEAGUE_ADMIN}/players`,
  `${LEAGUE_ADMIN}/games`,
  `${LEAGUE_ADMIN}/games/unmatched`,
  `${LEAGUE_ADMIN}/fields`,
  `${LEAGUE_ADMIN}/schedule`,
  `${LEAGUE_ADMIN}/import`,
  `${LEAGUE_ADMIN}/announcements`,
]);

/** Record pages by section prefix, mapped to the list page they fall back to. */
const RECORD_SECTIONS: Array<[prefix: string, listPage: string]> = [
  [`${LEAGUE_ADMIN}/players/`, `${LEAGUE_ADMIN}/players`],
  [`${LEAGUE_ADMIN}/games/`, `${LEAGUE_ADMIN}/games`],
  [`${LEAGUE_ADMIN}/opponent-teams/`, LEAGUE_ADMIN],
];

function withLeague(path: string, newLeagueId: string, keptParams?: URLSearchParams): string {
  const params = new URLSearchParams(keptParams);
  params.set('leagueId', newLeagueId);
  return `${path}?${params.toString()}`;
}

export function leagueSwitchDestination(
  pathname: string,
  searchParams: { toString(): string } | null,
  newLeagueId: string,
): string | null {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;

  if (path === '/league/setup') return withLeague(LEAGUE_ADMIN, newLeagueId);

  if (LIST_PAGES.has(path)) {
    return withLeague(path, newLeagueId, new URLSearchParams(searchParams?.toString() ?? ''));
  }

  if (!path.startsWith(`${LEAGUE_ADMIN}/`)) return null;

  const section = RECORD_SECTIONS.find(([prefix]) => path.startsWith(prefix));
  return withLeague(section ? section[1] : LEAGUE_ADMIN, newLeagueId);
}
