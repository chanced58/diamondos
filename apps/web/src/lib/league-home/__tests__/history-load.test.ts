import { fakeDb, type FakeCall, type FakeResult } from '../../services/__tests__/fake-db';

jest.mock('server-only', () => ({}));
let mockDb: ReturnType<typeof fakeDb>;
jest.mock('@supabase/supabase-js', () => ({ createClient: () => mockDb.db }));

import { getLeagueHistoryData } from '../history-load';

const LEAGUE = { id: 'league-1', name: 'Valley MSBL', logo_url: null, visibility: 'public', home_theme: null };

function gameRow(id: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    game_date: '2009-08-12',
    game_time: '19:00:00',
    location: 'Storey Park',
    round: 'Playoffs',
    is_playoff: true,
    is_forfeit: false,
    outcome: 'home',
    home_team_id: 'team-iso',
    home_opponent_team_id: null,
    home_source_label: 'Isotopes',
    home_runs: 10,
    home_hits: 12,
    home_errors: 1,
    away_team_id: null,
    away_opponent_team_id: 'opp-ath',
    away_source_label: 'Athletics',
    away_runs: 9,
    away_hits: 14,
    away_errors: 7,
    ...extra,
  };
}

function setup(results: Record<string, FakeResult | ((call: FakeCall) => FakeResult)>) {
  mockDb = fakeDb({ 'leagues.select': { data: LEAGUE }, ...results });
  return mockDb;
}

describe('getLeagueHistoryData', () => {
  it('answers not found for an unknown league', async () => {
    setup({ 'leagues.select': { data: null } });
    await expect(getLeagueHistoryData('nope', false)).resolves.toEqual({ notFound: true });
  });

  it('shows a signed-in-only league to no anonymous viewer, reading none of its games', async () => {
    const { calls } = setup({ 'leagues.select': { data: { ...LEAGUE, visibility: 'signed_in' } } });
    await expect(getLeagueHistoryData('valley', false)).resolves.toEqual({
      blocked: true,
      league: { name: 'Valley MSBL' },
    });
    expect(calls.some((c) => c.table === 'historical_games')).toBe(false);
  });

  it('says there is no history when the league has no imported games', async () => {
    setup({ 'historical_games.select': { data: [] } });
    const data = await getLeagueHistoryData('valley', false);
    expect(data).toMatchObject({ season: null, seasons: [], standings: [], playoffs: [] });
  });

  it("reads the chosen season's games with the teams' current names", async () => {
    const { calls } = setup({
      'historical_games.select': (call: FakeCall): FakeResult =>
        call.filters.season_year === undefined
          ? {
              data: [
                { season_year: 2009, season_label: 'Summer 2009' },
                { season_year: 2010, season_label: 'Summer 2010' },
              ],
            }
          : { data: [gameRow('g1')] },
      'teams.select': { data: [{ id: 'team-iso', name: 'Albuquerque Isotopes' }] },
      'opponent_teams.select': { data: [{ id: 'opp-ath', name: 'Athletics' }] },
    });

    const data = await getLeagueHistoryData('valley', true, '2009-Summer 2009');

    expect(data).toMatchObject({
      season: { key: '2009-Summer 2009', year: 2009, label: 'Summer 2009' },
      standings: [],
      regularSeason: [],
      playoffs: [
        {
          round: 'Playoffs',
          games: [
            {
              gameTime: '19:00',
              home: { key: 'team-iso', name: 'Albuquerque Isotopes', runs: 10 },
              away: { key: 'opp-ath', name: 'Athletics', runs: 9 },
            },
          ],
        },
      ],
    });
    const gamesRead = calls.find((c) => c.table === 'historical_games' && c.filters.season_year !== undefined);
    expect(gamesRead?.filters).toMatchObject({ league_id: 'league-1', season_year: 2009, season_label: 'Summer 2009' });
  });
  it('shows a game two imports of the season hold once, from the newer import', async () => {
    setup({
      'historical_games.select': (call: FakeCall): FakeResult =>
        call.filters.season_year === undefined
          ? { data: [{ season_year: 2009, season_label: 'Summer 2009' }] }
          : {
              data: [
                gameRow('old', { batch_id: 'b1', imported_at: '2026-01-01T00:00:00Z', external_game_id: 'a.csv#1', home_runs: 3 }),
                gameRow('new', { batch_id: 'b2', imported_at: '2026-02-01T00:00:00Z', external_game_id: 'b.csv#1' }),
              ],
            },
      'teams.select': { data: [{ id: 'team-iso', name: 'Albuquerque Isotopes' }] },
      'opponent_teams.select': { data: [{ id: 'opp-ath', name: 'Athletics' }] },
    });

    const data = await getLeagueHistoryData('valley', false);

    expect(data).toMatchObject({ playoffs: [{ games: [{ id: 'new', home: { runs: 10 } }] }] });
    if (!('playoffs' in data)) throw new Error('expected history');
    expect(data.playoffs[0].games).toHaveLength(1);
  });
});
