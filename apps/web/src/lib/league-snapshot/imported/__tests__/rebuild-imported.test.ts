import { listImportedSeasons, rebuildImportedSeasonSnapshot } from '../rebuild-imported';
import { fakeDb } from './fake-db';

const LEAGUE = 'L';

function historyRow(over: Record<string, unknown>) {
  return {
    id: `row-${Math.random()}`,
    batch_id: 'done',
    league_id: LEAGUE,
    team_id: 't1',
    opponent_team_id: null,
    player_id: 'p1',
    player_name: 'Ada Lovelace',
    season_year: 2009,
    season_label: 'Summer 2009',
    game_date: null,
    external_game_id: null,
    is_season_summary: true,
    games_played: 10,
    bat_pa: 40,
    bat_ab: 36,
    bat_h: 12,
    ...over,
  };
}

function tables() {
  return {
    leagues: [{ id: LEAGUE, scoring_settings: {} }],
    import_batches: [
      { id: 'done', league_id: LEAGUE, status: 'completed', committed_at: '2026-01-01T00:00:00Z' },
      { id: 'undone', league_id: LEAGUE, status: 'rolled_back', committed_at: '2026-02-01T00:00:00Z' },
      // A commit records one season, so 2008 is its own batch.
      { id: 'done-2008', league_id: LEAGUE, status: 'completed', committed_at: '2026-01-02T00:00:00Z' },
    ],
    historical_player_game_stats: [
      historyRow({}),
      historyRow({ batch_id: 'undone', bat_h: 30 }),
      historyRow({ batch_id: 'done-2008', season_label: 'Summer', season_year: 2008, bat_h: 5 }),
    ],
    historical_team_game_stats: [],
    league_members: [{ league_id: LEAGUE, team_id: 't1', opponent_team_id: null, division_id: null }],
    teams: [{ id: 't1', name: 'Reds' }],
    opponent_teams: [],
    players: [{ id: 'p1', first_name: 'Ada', last_name: 'Lovelace' }],
    league_players: [{ league_id: LEAGUE, player_id: 'p1', public_opt_out: false }],
  };
}

describe('rebuildImportedSeasonSnapshot', () => {
  it('should replace only import rows for the season', async () => {
    const fake = fakeDb(tables());
    await rebuildImportedSeasonSnapshot(fake.db, LEAGUE, 'Summer 2009');
    expect(fake.deletes).toHaveLength(4);
    for (const entry of fake.deletes) {
      expect(entry.filters).toEqual(expect.arrayContaining([['season', 'Summer 2009'], ['source', 'import']]));
    }
    const players = fake.inserts.find((entry) => entry.table === 'league_player_stat_snapshot');
    expect(players?.rows.every((row) => row.source === 'import')).toBe(true);
  });

  it('should ignore rows of rolled-back batches', async () => {
    const fake = fakeDb(tables());
    await rebuildImportedSeasonSnapshot(fake.db, LEAGUE, 'Summer 2009');
    const players = fake.inserts.find((entry) => entry.table === 'league_player_stat_snapshot');
    const season = players?.rows.find((row) => row.scope === 'season');
    expect((season?.stats as Record<string, number>).hits).toBe(12);
  });
});

describe('rebuildImportedSeasonSnapshot reads', () => {
  it('should mask an opted-out player in a league with over 1000 registered players', async () => {
    const data = tables();
    data.league_players = [
      ...Array.from({ length: 1000 }, (_, i) => ({ league_id: LEAGUE, player_id: `other-${i}`, public_opt_out: false })),
      { league_id: LEAGUE, player_id: 'p1', public_opt_out: true },
    ];
    const fake = fakeDb(data);
    await rebuildImportedSeasonSnapshot(fake.db, LEAGUE, 'Summer 2009');
    const players = fake.inserts.find((entry) => entry.table === 'league_player_stat_snapshot');
    expect(players?.rows.every((row) => row.public_opt_out === true)).toBe(true);
  });

  it('should key game rows by the source game id so batches add up', async () => {
    const data = tables();
    data.import_batches.push({ id: 'second', league_id: LEAGUE, status: 'completed', committed_at: '2026-03-01T00:00:00Z' });
    data.historical_player_game_stats = [
      historyRow({ is_season_summary: false, games_played: 1, external_game_id: 'g1', game_date: '2009-06-01', bat_h: 1 }),
      historyRow({ batch_id: 'second', is_season_summary: false, games_played: 1, external_game_id: 'g2', game_date: '2009-06-02', bat_h: 2 }),
    ];
    const fake = fakeDb(data);
    await rebuildImportedSeasonSnapshot(fake.db, LEAGUE, 'Summer 2009');
    const players = fake.inserts.find((entry) => entry.table === 'league_player_stat_snapshot');
    const season = players?.rows.find((row) => row.scope === 'season');
    expect((season?.stats as Record<string, number>).hits).toBe(3);
  });
});

describe('rebuildImportedSeasonSnapshot batches', () => {
  const batch = (id: string, season: { seasonYear: number; seasonLabel: string } | null, committed = '2026-01-01T00:00:00Z') => ({
    id, league_id: LEAGUE, status: 'completed', committed_at: committed, mapping: season ? { season } : {},
  });

  it("should read history only for the season's own batches", async () => {
    const data = tables();
    data.import_batches = [batch('done', { seasonYear: 2009, seasonLabel: 'Summer 2009' }), batch('other', { seasonYear: 2008, seasonLabel: 'Summer 2008' })];
    const fake = fakeDb(data);
    await rebuildImportedSeasonSnapshot(fake.db, LEAGUE, 'Summer 2009');
    const historyReads = fake.reads.filter((r) => r.table === 'historical_player_game_stats');
    expect(historyReads.length).toBeGreaterThan(0);
    for (const r of historyReads) expect(r.inFilters).toContainEqual(['batch_id', ['done']]);
  });

  it('should page completed batches past the row cap', async () => {
    const data = tables();
    data.import_batches = [
      ...Array.from({ length: 1000 }, (_, i) => batch(`old-${String(i).padStart(4, '0')}`, { seasonYear: 2001, seasonLabel: 'Spring 2001' })),
      batch('zz-done', { seasonYear: 2009, seasonLabel: 'Summer 2009' }),
    ];
    data.historical_player_game_stats = [historyRow({ batch_id: 'zz-done' })];
    const fake = fakeDb(data);
    await rebuildImportedSeasonSnapshot(fake.db, LEAGUE, 'Summer 2009');
    const players = fake.inserts.find((entry) => entry.table === 'league_player_stat_snapshot');
    expect(players?.rows.length).toBeGreaterThan(0);
  });

  it('should rebuild again when an import is undone during the rebuild', async () => {
    const data = tables();
    let undone = false;
    const fake = fakeDb(data, {}, (table) => {
      if (table !== 'league_player_stat_snapshot' || undone) return;
      undone = true;
      data.import_batches.find((b) => b.id === 'done')!.status = 'rolled_back';
    });
    await rebuildImportedSeasonSnapshot(fake.db, LEAGUE, 'Summer 2009');
    // The second pass finds no completed batch for the season and clears its rows.
    expect(fake.deletes.length).toBe(8);
    expect(fake.inserts.filter((entry) => entry.table === 'league_player_stat_snapshot')).toHaveLength(1);
  });
});

describe('listImportedSeasons', () => {
  it('should list a season that only has imported snapshot rows left, so an undo clears it', async () => {
    const data = tables();
    const fake = fakeDb(data, {
      league_snapshot_seasons: [
        { season: 'Summer 2007', has_live_play: false, has_import: true },
        { season: 'Spring 2026', has_live_play: true, has_import: false },
      ],
    });
    expect((await listImportedSeasons(fake.db, LEAGUE)).sort()).toEqual(['Summer 2007', 'Summer 2008', 'Summer 2009']);
  });

  it("should name each completed import's season", async () => {
    const fake = fakeDb(tables());
    expect((await listImportedSeasons(fake.db, LEAGUE)).sort()).toEqual(['Summer 2008', 'Summer 2009']);
  });
});
