/** URL of a team's public stat page: for `season`, or with none, for the season the league shows by default (`defaultSeason`). */
export function teamHref(slug: string, teamId: string, season?: string): string {
  const base = `/l/${slug}/team/${teamId}`;
  return season ? `${base}?season=${encodeURIComponent(season)}` : base;
}
