/** A league button on the organization home page. */
export interface OrganizationHomeLeague {
  id: string;
  name: string;
  slug: string;
  logoUrl: string | null;
  currentSeason: string | null;
}

export interface OrganizationLeagueRow {
  id: string;
  name: string;
  slug: string | null;
  setup_completed_at: string | null;
  logo_url: string | null;
  current_season: string | null;
}

/**
 * The organization's leagues its home page shows, by name: every league with a
 * league page (a slug, setup finished) that the organization admin hasn't hidden.
 */
export function visibleHomeLeagues(
  leagues: OrganizationLeagueRow[],
  hiddenLeagueIds: ReadonlySet<string>,
): OrganizationHomeLeague[] {
  return leagues
    .filter((league): league is OrganizationLeagueRow & { slug: string } =>
      Boolean(league.slug) && league.setup_completed_at !== null && !hiddenLeagueIds.has(league.id),
    )
    .map((league) => ({
      id: league.id,
      name: league.name,
      slug: league.slug,
      logoUrl: league.logo_url,
      currentSeason: league.current_season,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
