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
    ],
    historical_player_game_stats: [
      historyRow({}),
      historyRow({ batch_id: 'undone', bat_h: 30 }),
      historyRow({ season_label: 'Summer', season_year: 2008, bat_h: 5 }),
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

describe('listImportedSeasons', () => {
  it("should name each completed import's season", async () => {
    const fake = fakeDb(tables());
    expect((await listImportedSeasons(fake.db, LEAGUE)).sort()).toEqual(['Summer 2008', 'Summer 2009']);
  });
});
