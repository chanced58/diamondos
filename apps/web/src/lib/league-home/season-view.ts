import type { SupabaseClient } from '@supabase/supabase-js';
import { compareSeasonNames } from '@baseball/shared';
import type { SnapshotSource } from '../league-snapshot/aggregate';

/** One snapshot season of a league (`league_snapshot_seasons`). */
export interface SeasonRow {
  season: string;
  /** A live game or stat line exists: the season was played in InningLink. */
  hasLivePlay: boolean;
  hasImport: boolean;
}

/** A season in the league pages' picker. */
export interface SeasonOption {
  season: string;
  /** Shown from imported history (not played in InningLink). */
  imported: boolean;
  /** The league's current season. */
  current: boolean;
}

export interface SeasonView {
  season: string;
  /** Which snapshot rows the pages read for the season. */
  source: SnapshotSource;
  /** Every season, newest first. */
  options: SeasonOption[];
  /** Set when the season shown is the current one and nothing is in it yet. */
  notStarted: { latestPlayed: string | null } | null;
}

/** Which rows the league pages read for a season: imported ones only when it was imported and never played in InningLink. */
export function seasonSource(row: SeasonRow | undefined): SnapshotSource {
  return row && !row.hasLivePlay && row.hasImport ? 'import' : 'live';
}

/**
 * The season a league page shows with no `?season=`: the current one, else the
 * newest. Links to it leave the season out, since robots.txt keeps most crawlers
 * off addresses with a query string. Undefined when the league has no season.
 */
export function defaultSeason(options: readonly SeasonOption[]): string | undefined {
  return (options.find((option) => option.current) ?? options[0])?.season;
}

/**
 * The season the league pages show and which rows they read for it: `?season=`
 * when the league has that season, else the league's current season, else the newest. A season played in
 * InningLink reads its live rows; one that wasn't, but was imported, reads the
 * imported rows. The current season is listed even before it has rows.
 */
export function chooseSeasonView(rows: SeasonRow[], currentSeason: string | null, seasonParam?: string): SeasonView {
  const bySeason = new Map(rows.map((row) => [row.season, row]));
  const names = new Set(rows.map((row) => row.season));
  if (currentSeason) names.add(currentSeason);
  const sorted = [...names].sort(compareSeasonNames);

  const options: SeasonOption[] = sorted.map((season) => {
    const row = bySeason.get(season);
    return { season, imported: !!row && !row.hasLivePlay && row.hasImport, current: season === currentSeason };
  });

  // A requested season the league doesn't have falls back to the default, so
  // the picker always shows the season the page shows.
  const requested = seasonParam !== undefined && names.has(seasonParam) ? seasonParam : undefined;
  const season = requested ?? defaultSeason(options) ?? '';
  const row = bySeason.get(season);
  const source = seasonSource(row);

  const hasContent = (r: SeasonRow | undefined) => !!r && (r.hasLivePlay || r.hasImport);
  const notStarted =
    season !== '' && season === currentSeason && !hasContent(row)
      ? { latestPlayed: sorted.find((name) => name !== season && hasContent(bySeason.get(name))) ?? null }
      : null;

  return { season, source, options, notStarted };
}

/** `chooseSeasonView` over the league's snapshot seasons. Throws with the league id on a read error. */
export async function loadSeasonView(
  db: SupabaseClient,
  leagueId: string,
  currentSeason: string | null,
  seasonParam?: string,
): Promise<SeasonView> {
  const { data, error } = await db.rpc('league_snapshot_seasons', { p_league_id: leagueId });
  if (error) throw new Error(`[league-home] season list failed league=${leagueId}: ${error.message}`);
  const rows = ((data ?? []) as Array<{ season: string; has_live_play: boolean; has_import: boolean }>).map((row) => ({
    season: row.season,
    hasLivePlay: row.has_live_play,
    hasImport: row.has_import,
  }));
  return chooseSeasonView(rows, currentSeason?.trim() || null, seasonParam);
}
