import { compareSeasonNames } from '@baseball/shared';

/** A season League Admin → Awards offers. */
export interface AwardSeason {
  season: string;
  isCurrent: boolean;
  /** Added on the awards page (`league_award_seasons`). */
  addedHere: boolean;
  /** Some award has a winner in it. */
  hasWinners: boolean;
}

/**
 * The seasons an admin can record awards for: the league's snapshot seasons,
 * its current season, seasons added on the awards page and any season that
 * already has winners (so one whose import was undone stays reachable).
 * Names match case-insensitively. A season with winners keeps the spelling
 * they were saved under, so they stay listed and editable; otherwise the first
 * spelling wins in that order. Newest first.
 */
export function mergeAwardSeasons(input: {
  snapshotSeasons: string[];
  currentSeason: string | null;
  addedSeasons: string[];
  winnerSeasons: string[];
}): AwardSeason[] {
  const byKey = new Map<string, AwardSeason>();
  const add = (season: string): AwardSeason => {
    const key = season.toLowerCase();
    let entry = byKey.get(key);
    if (!entry) {
      entry = { season, isCurrent: false, addedHere: false, hasWinners: false };
      byKey.set(key, entry);
    }
    return entry;
  };
  for (const season of input.snapshotSeasons) add(season);
  if (input.currentSeason) add(input.currentSeason).isCurrent = true;
  for (const season of input.addedSeasons) add(season).addedHere = true;
  for (const season of input.winnerSeasons) {
    const entry = add(season);
    if (!entry.hasWinners) entry.season = season;
    entry.hasWinners = true;
  }
  return [...byKey.values()].sort((a, b) => compareSeasonNames(a.season, b.season));
}

/** Seasons, newest first, that have no champion yet, leaving out the season in progress. */
export function missingChampionSeasons(seasons: AwardSeason[], championSeasons: ReadonlySet<string>): string[] {
  return seasons.filter((s) => !s.isCurrent && !championSeasons.has(s.season)).map((s) => s.season);
}

/**
 * The season the league home's Champions & Awards section shows: the page's
 * season when it has any entry, else the newest season that has one.
 */
export function pickSectionSeason(
  pageSeason: string,
  seasonsWithEntries: string[],
): { season: string; isFallback: boolean } | null {
  const key = pageSeason.toLowerCase();
  const same = seasonsWithEntries.find((season) => season.toLowerCase() === key);
  if (same) return { season: same, isFallback: false };
  const newest = [...seasonsWithEntries].sort(compareSeasonNames)[0];
  return newest ? { season: newest, isFallback: true } : null;
}
