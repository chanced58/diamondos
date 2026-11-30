/**
 * The season League Games shows: the one asked for, else the league's current
 * season, else the first one it has games in (newest first), so the season
 * select is never blank while there are seasons to pick.
 */
export function chooseGamesSeason(
  requested: string | null,
  currentSeason: string | null,
  seasons: string[],
): string | null {
  return requested ?? currentSeason ?? seasons[0] ?? null;
}
