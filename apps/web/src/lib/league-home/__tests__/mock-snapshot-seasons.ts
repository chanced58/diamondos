type Row = Record<string, unknown>;

/** A row's value for a filter, reading a missing `source` as live (fixtures predate the column). */
export function mockColumn(row: Row, column: string): unknown {
  return column === 'source' ? row.source ?? 'live' : row[column];
}

/**
 * `league_snapshot_seasons` over in-memory snapshot tables, for loader tests'
 * fake clients: a season is played once a live standings row has a game or a
 * live player row exists.
 */
export function mockSnapshotSeasons(tables: Record<string, Row[]>, leagueId: string) {
  const seasons = new Map<string, { season: string; has_live_play: boolean; has_import: boolean }>();
  const note = (row: Row, played: boolean) => {
    if (row.league_id !== leagueId) return;
    const season = row.season as string;
    const entry = seasons.get(season) ?? { season, has_live_play: false, has_import: false };
    const source = mockColumn(row, 'source');
    if (source === 'live' && played) entry.has_live_play = true;
    if (source === 'import') entry.has_import = true;
    seasons.set(season, entry);
  };
  for (const row of tables.league_standings_snapshot ?? []) {
    note(row, Number(row.wins ?? 0) + Number(row.losses ?? 0) + Number(row.ties ?? 0) > 0);
  }
  for (const row of tables.league_player_stat_snapshot ?? []) note(row, true);
  for (const row of tables.league_team_stat_snapshot ?? []) note(row, false);
  return { data: [...seasons.values()], error: null };
}
