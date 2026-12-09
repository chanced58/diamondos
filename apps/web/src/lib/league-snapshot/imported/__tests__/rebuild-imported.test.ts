import { listImportedSeasons, rebuildImportedSeasonSnapshot } from '../rebuild-imported';
import { fakeDb, lastReplacement } from './fake-db';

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
    historical_team_game_stats: [] as Record<string, unknown>[],
    historical_games: [] as Record<string, unknown>[],
    league_members: [{ league_id: LEAGUE, team_id: 't1', opponent_team_id: null, division_id: null }],
    teams: [{ id: 't1', name: 'Reds' }],
    opponent_teams: [] as Record<string, unknown>[],
    players: [{ id: 'p1', first_name: 'Ada', last_name: 'Lovelace' }],
    league_players: [{ league_id: LEAGUE, player_id: 'p1', public_opt_out: false }],
  };
}

describe('rebuildImportedSeasonSnapshot', () => {
  it('should replace the season through the version-checked function, against the completed batches it read', async () => {
    const fake = fakeDb(tables());
    await rebuildImportedSeasonSnapshot(fake.db, LEAGUE, 'Summer 2009');
    const calls = fake.rpcCalls.filter((c) => c.fn === 'replace_league_import_snapshot');
    expect(calls).toHaveLength(1);
    expect(calls[0].args).toMatchObject({ p_league_id: LEAGUE, p_season: 'Summer 2009' });
    expect([...(calls[0].args.p_expected_batch_ids as string[])].sort()).toEqual(['done', 'done-2008']);
    // Nothing is written row by row.
    expect(fake.deletes).toHaveLength(0);
    expect(fake.inserts).toHaveLength(0);
  });

  it('should ignore rows of rolled-back batches', async () => {
    const fake = fakeDb(tables());
    await rebuildImportedSeasonSnapshot(fake.db, LEAGUE, 'Summer 2009');
    const season = lastReplacement(fake)?.players.find((row) => row.scope === 'season');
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
    expect(lastReplacement(fake)?.players.every((row) => row.public_opt_out === true)).toBe(true);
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
    const season = lastReplacement(fake)?.players.find((row) => row.scope === 'season');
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
    expect(lastReplacement(fake)?.players.length).toBeGreaterThan(0);
  });

  it('should read again and rebuild when an import is undone before the write', async () => {
    const data = tables();
    let undone = false;
    const fake = fakeDb(data, {
      // The undo lands between the rebuild's read and its write, so the write is refused once.
      replace_league_import_snapshot: () => {
        if (!undone) {
          undone = true;
          data.import_batches.find((b) => b.id === 'done')!.status = 'rolled_back';
          return { data: null, error: { message: 'changed', hint: 'import_batches_changed' } };
        }
        return { data: null, error: null };
      },
    });
    await rebuildImportedSeasonSnapshot(fake.db, LEAGUE, 'Summer 2009');
    const calls = fake.rpcCalls.filter((c) => c.fn === 'replace_league_import_snapshot');
    expect(calls).toHaveLength(2);
    // The second pass sees the season has no completed batch and clears it.
    expect(calls[1].args.p_players).toEqual([]);
    expect(calls[1].args.p_expected_batch_ids).toEqual(['done-2008']);
  });

  it('should throw, not leave stale rows quietly, when imports keep changing', async () => {
    const fake = fakeDb(tables(), {
      replace_league_import_snapshot: () => ({ data: null, error: { message: 'changed', hint: 'import_batches_changed' } }),
    });
    await expect(rebuildImportedSeasonSnapshot(fake.db, LEAGUE, 'Summer 2009')).rejects.toThrow('kept changing');
    expect(fake.rpcCalls.filter((c) => c.fn === 'replace_league_import_snapshot')).toHaveLength(5);
  });

  it('should throw on any other write error', async () => {
    const fake = fakeDb(tables(), {
      replace_league_import_snapshot: () => ({ data: null, error: { message: 'disk full' } }),
    });
    await expect(rebuildImportedSeasonSnapshot(fake.db, LEAGUE, 'Summer 2009')).rejects.toThrow('disk full');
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

function gameRow(over: Record<string, unknown>) {
  return {
    id: `game-${Math.random()}`,
    batch_id: 'done',
    league_id: LEAGUE,
    season_year: 2009,
    season_label: 'Summer 2009',
    external_game_id: null,
    game_date: '2009-06-01',
    game_time: '19:00',
    is_playoff: false,
    outcome: 'home',
    home_team_id: 't1',
    home_opponent_team_id: null,
    away_team_id: null,
    away_opponent_team_id: 'ot1',
    home_runs: 6,
    away_runs: 2,
    ...over,
  };
}

describe('rebuildImportedSeasonSnapshot game scores', () => {
  it("should build standings and team runs from the season's imported game scores", async () => {
    const data = tables();
    data.opponent_teams = [{ id: 'ot1', name: 'Old Team' }];
    data.historical_games = [
      gameRow({}),
      gameRow({ game_date: '2009-06-08', outcome: 'away', home_runs: 1, away_runs: 3 }),
      // Another season's import and a rolled-back import don't count.
      gameRow({ batch_id: 'done-2008', season_year: 2008, season_label: 'Summer' }),
      gameRow({ batch_id: 'undone', game_date: '2009-06-15' }),
    ];
    const fake = fakeDb(data);
    await rebuildImportedSeasonSnapshot(fake.db, LEAGUE, 'Summer 2009');
    const written = lastReplacement(fake);
    expect(written?.standings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ team_id: 't1', wins: 1, losses: 1, runs_for: 7, runs_against: 5 }),
        expect.objectContaining({ opponent_team_id: 'ot1', team_name: 'Old Team', wins: 1, losses: 1 }),
      ]),
    );
    const reds = written?.teamStats.find((row) => row.team_id === 't1');
    expect(reds?.stats).toMatchObject({ runsScored: 7, runDiff: 2 });
  });
});

describe('rebuildImportedSeasonSnapshot with player combines', () => {
  it("should read the kept player's name and opt-out for a combine", async () => {
    const data = {
      ...tables(),
      players: [
        { id: 'p1', first_name: 'Ada', last_name: 'Lovelace' },
        { id: 'k1', first_name: 'Augusta', last_name: 'King' },
      ],
      league_players: [{ league_id: LEAGUE, player_id: 'p1', public_opt_out: true }],
      league_player_merges: [
        { id: 'm1', league_id: LEAGUE, source_player_id: 'p1', target_player_id: 'k1', seasons: ['Summer 2009'], undone_at: null },
      ],
    };
    const fake = fakeDb(data);
    await rebuildImportedSeasonSnapshot(fake.db, LEAGUE, 'Summer 2009');
    const players = lastReplacement(fake)?.players ?? [];
    expect(players.some((row) => row.player_id === 'p1')).toBe(false);
    expect(players.find((row) => row.scope === 'season')).toMatchObject({
      player_id: 'k1',
      first_name: 'Augusta',
      last_name: 'King',
      public_opt_out: true,
    });
  });

  it('should rebuild again when a combine is undone while the rebuild writes', async () => {
    const data = {
      ...tables(),
      players: [
        { id: 'p1', first_name: 'Ada', last_name: 'Lovelace' },
        { id: 'k1', first_name: 'Augusta', last_name: 'King' },
      ],
      league_player_merges: [
        { id: 'm1', league_id: LEAGUE, source_player_id: 'p1', target_player_id: 'k1', seasons: null, undone_at: null as string | null },
      ],
    };
    let writes = 0;
    const fake = fakeDb(data, {
      // The undo commits after this rebuild read the combines, so its first write still applies m1.
      replace_league_import_snapshot: () => {
        writes++;
        if (writes === 1) data.league_player_merges[0].undone_at = '2026-12-07T00:00:00Z';
        return { data: null, error: null };
      },
    });
    await rebuildImportedSeasonSnapshot(fake.db, LEAGUE, 'Summer 2009');
    expect(writes).toBe(2);
    expect(lastReplacement(fake)?.players.find((row) => row.scope === 'season')?.player_id).toBe('p1');
  });

  it('should rebuild again when a player it read is renamed before its write lands', async () => {
    const data = { ...tables(), players: [{ id: 'p1', first_name: 'Ada', last_name: 'Lovelace', updated_at: '2026-12-01T00:00:00Z' }] };
    let writes = 0;
    const fake = fakeDb(data, {
      // The rename (and its own rebuild) finishes after this rebuild read the old name.
      replace_league_import_snapshot: () => {
        writes++;
        if (writes === 1) Object.assign(data.players[0], { first_name: 'Augusta', updated_at: '2026-12-09T00:00:00Z' });
        return { data: null, error: null };
      },
    });
    await rebuildImportedSeasonSnapshot(fake.db, LEAGUE, 'Summer 2009');
    expect(writes).toBe(2);
    expect(lastReplacement(fake)?.players.find((row) => row.scope === 'season')).toMatchObject({
      player_id: 'p1',
      first_name: 'Augusta',
    });
  });

  it('should write once when no player it read changes', async () => {
    const data = { ...tables(), players: [{ id: 'p1', first_name: 'Ada', last_name: 'Lovelace', updated_at: '2026-12-01T00:00:00Z' }] };
    const fake = fakeDb(data);
    await rebuildImportedSeasonSnapshot(fake.db, LEAGUE, 'Summer 2009');
    expect(fake.rpcCalls.filter((c) => c.fn === 'replace_league_import_snapshot')).toHaveLength(1);
  });

  it('should throw rather than keep rebuilding when a player keeps changing', async () => {
    const data = { ...tables(), players: [{ id: 'p1', first_name: 'Ada', last_name: 'Lovelace', updated_at: 't0' }] };
    let writes = 0;
    const fake = fakeDb(data, {
      replace_league_import_snapshot: () => {
        writes++;
        data.players[0].updated_at = `t${writes}`;
        return { data: null, error: null };
      },
    });
    await expect(rebuildImportedSeasonSnapshot(fake.db, LEAGUE, 'Summer 2009')).rejects.toThrow(/player names/);
    expect(writes).toBe(5);
  });

  it('should leave a season the combine does not name alone', async () => {
    const data = {
      ...tables(),
      league_player_merges: [
        { id: 'm1', league_id: LEAGUE, source_player_id: 'p1', target_player_id: 'k1', seasons: ['Summer 2010'], undone_at: null },
      ],
    };
    const fake = fakeDb(data);
    await rebuildImportedSeasonSnapshot(fake.db, LEAGUE, 'Summer 2009');
    expect(lastReplacement(fake)?.players.find((row) => row.scope === 'season')?.player_id).toBe('p1');
  });
});

describe('rebuildImportedSeasonSnapshot combine chains', () => {
  it('should hide the kept player when an intermediate record in the chain opted out', async () => {
    const data = {
      ...tables(),
      players: [
        { id: 'p1', first_name: 'Ada', last_name: 'Lovelace' },
        { id: 'b1', first_name: 'Ada', last_name: 'B' },
        { id: 'k1', first_name: 'Augusta', last_name: 'King' },
      ],
      league_players: [{ league_id: LEAGUE, player_id: 'b1', public_opt_out: true }],
      league_player_merges: [
        { id: 'm1', league_id: LEAGUE, source_player_id: 'p1', target_player_id: 'b1', seasons: null, undone_at: null },
        { id: 'm2', league_id: LEAGUE, source_player_id: 'b1', target_player_id: 'k1', seasons: null, undone_at: null },
      ],
    };
    const fake = fakeDb(data);
    await rebuildImportedSeasonSnapshot(fake.db, LEAGUE, 'Summer 2009');
    expect(lastReplacement(fake)?.players.find((row) => row.scope === 'season')).toMatchObject({
      player_id: 'k1',
      public_opt_out: true,
    });
  });
});
