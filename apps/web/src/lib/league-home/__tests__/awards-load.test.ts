import { awardFakeDb, type AwardFakeDb, type Row } from '../../services/league-admin/__tests__/award-fake-db';

jest.mock('server-only', () => ({}));
const mockReportError = jest.fn();
jest.mock('@/lib/errors/report-error', () => ({ reportError: (...a: unknown[]) => mockReportError(...a) }));
let mockDb: AwardFakeDb;
jest.mock('@supabase/supabase-js', () => ({ createClient: () => mockDb.db }));

import { getLeagueAwardsData, loadLeagueAwardsPublic } from '../awards-load';

const LEAGUE = 'league-1';
const CHAMPION = 'award-champ';
const MVP = 'award-mvp';
const SPORTS = 'award-sports';
const TEAM_A = 'team-a';
const HIST = 'opp-hist';
const P1 = 'player-1';
const P_DUP = 'player-dup';

const award = (id: string, overrides: Row = {}): Row => ({
  id,
  league_id: LEAGUE,
  name: 'MVP',
  description: '',
  recipient: 'player',
  is_champion: false,
  sort_order: 0,
  created_at: '2027-01-01T00:00:00Z',
  ...overrides,
});

const winner = (id: string, overrides: Row): Row => ({
  id,
  league_id: LEAGUE,
  season: '2025 Summer',
  player_id: null,
  player_name: '',
  team_id: null,
  opponent_team_id: null,
  team_name: '',
  note: '',
  created_at: `2027-01-0${id.length % 9}T00:00:00Z`,
  ...overrides,
});

function tables(overrides: Record<string, Row[]> = {}): Record<string, Row[]> {
  return {
    leagues: [{ id: LEAGUE, name: 'Valley League', slug: 'valley', logo_url: null, visibility: 'public', home_theme: null }],
    league_awards: [
      award(CHAMPION, { name: 'League Champion', recipient: 'team', is_champion: true }),
      award(MVP, { name: 'MVP' }),
      award(SPORTS, { name: 'Sportsmanship', recipient: 'team', sort_order: 1 }),
    ],
    league_award_winners: [
      winner('w1', { award_id: CHAMPION, team_id: TEAM_A, team_name: 'Mudcats', note: '18-4' }),
      winner('w22', { award_id: MVP, player_id: P1, player_name: 'Derek Chen', team_id: TEAM_A, team_name: 'Mudcats' }),
      winner('w333', { award_id: CHAMPION, season: '2019 Summer', team_id: null, team_name: 'Gone Grays' }),
    ],
    teams: [{ id: TEAM_A, name: 'Mudcats' }],
    opponent_teams: [{ id: HIST, name: 'Eastside Expos' }],
    players: [
      { id: P1, first_name: 'Derek', last_name: 'Chen' },
      { id: P_DUP, first_name: 'Bob', last_name: 'Smith' },
    ],
    league_players: [{ league_id: LEAGUE, player_id: P1, public_opt_out: false }],
    league_player_merges: [],
    // Pages to link: P1 has a stat line in the league; the Mudcats have a 2025 Summer record.
    league_player_stat_snapshot: [{ league_id: LEAGUE, season: '2025 Summer', player_id: P1, public_opt_out: false }],
    league_standings_snapshot: [{ league_id: LEAGUE, season: '2025 Summer', team_id: TEAM_A }],
    league_team_stat_snapshot: [],
    ...overrides,
  };
}

describe('loadLeagueAwardsPublic', () => {
  it('should leave out seasons with no champion and no winners, newest first', async () => {
    mockDb = awardFakeDb(tables());
    const result = await loadLeagueAwardsPublic(mockDb.db, LEAGUE, true);
    expect(result.seasons.map((s) => s.season)).toEqual(['2025 Summer', '2019 Summer']);
    expect(result.seasons[0]).toMatchObject({
      champion: { teamName: 'Mudcats', teamId: TEAM_A, note: '18-4' },
      awards: [{ id: MVP, name: 'MVP', winners: [{ name: 'Derek Chen', playerId: P1, teamName: 'Mudcats', teamId: TEAM_A }] }],
    });
    expect(result.awards.map((a) => a.name)).toEqual(['MVP', 'Sportsmanship']);
  });

  it('should show a winner whose team row was deleted by its copied name, unlinked', async () => {
    mockDb = awardFakeDb(tables());
    const result = await loadLeagueAwardsPublic(mockDb.db, LEAGUE, false);
    expect(result.seasons[1].champion).toEqual({ teamName: 'Gone Grays', teamId: null, note: '' });
  });

  it('should keep winners of a season that is no longer in the snapshot', async () => {
    mockDb = awardFakeDb(tables());
    const result = await loadLeagueAwardsPublic(mockDb.db, LEAGUE, false);
    expect(result.seasons.some((s) => s.season === '2019 Summer')).toBe(true);
  });

  it('should show an opted-out player as "First L." without a link to a signed-out viewer, and in full to a signed-in one', async () => {
    mockDb = awardFakeDb(tables({ league_players: [{ league_id: LEAGUE, player_id: P1, public_opt_out: true }] }));
    const signedOut = await loadLeagueAwardsPublic(mockDb.db, LEAGUE, false);
    expect(signedOut.seasons[0].awards[0].winners[0]).toMatchObject({ name: 'Derek C.', playerId: null });
    const signedIn = await loadLeagueAwardsPublic(mockDb.db, LEAGUE, true);
    expect(signedIn.seasons[0].awards[0].winners[0]).toMatchObject({ name: 'Derek Chen', playerId: P1 });
  });

  it("should show a winner combined into another player for that season under the kept player's name and link", async () => {
    mockDb = awardFakeDb(
      tables({
        league_award_winners: [
          winner('w22', { award_id: MVP, player_id: P_DUP, player_name: 'Bob Smith', team_id: TEAM_A, team_name: 'Mudcats' }),
        ],
        league_player_merges: [
          { id: 'm1', league_id: LEAGUE, source_player_id: P_DUP, target_player_id: P1, seasons: ['2025 Summer'], undone_at: null },
        ],
      }),
    );
    const result = await loadLeagueAwardsPublic(mockDb.db, LEAGUE, true);
    expect(result.seasons[0].awards[0].winners[0]).toMatchObject({ name: 'Derek Chen', playerId: P1 });
  });

  it('should not link a combined winner for a signed-out viewer when the duplicate record opted out', async () => {
    mockDb = awardFakeDb(
      tables({
        league_award_winners: [
          winner('w22', { award_id: MVP, player_id: P_DUP, player_name: 'Bob Smith', team_id: TEAM_A, team_name: 'Mudcats' }),
        ],
        league_player_merges: [
          { id: 'm1', league_id: LEAGUE, source_player_id: P_DUP, target_player_id: P1, seasons: null, undone_at: null },
        ],
        league_players: [
          { league_id: LEAGUE, player_id: P1, public_opt_out: false },
          { league_id: LEAGUE, player_id: P_DUP, public_opt_out: true },
        ],
      }),
    );
    const result = await loadLeagueAwardsPublic(mockDb.db, LEAGUE, false);
    expect(result.seasons[0].awards[0].winners[0]).toMatchObject({ name: 'Derek C.', playerId: null });
  });

  it('should honor an opt-out of a duplicate combined into the kept player when the award went to the kept player', async () => {
    mockDb = awardFakeDb(
      tables({
        league_player_merges: [
          { id: 'm1', league_id: LEAGUE, source_player_id: P_DUP, target_player_id: P1, seasons: null, undone_at: null },
        ],
        league_players: [
          { league_id: LEAGUE, player_id: P1, public_opt_out: false },
          { league_id: LEAGUE, player_id: P_DUP, public_opt_out: true },
        ],
      }),
    );
    const result = await loadLeagueAwardsPublic(mockDb.db, LEAGUE, false);
    expect(result.seasons[0].awards[0].winners[0]).toMatchObject({ name: 'Derek C.', playerId: null });
  });

  it('should not link a winner who has no stat line in the league, nor a team with no page for that season', async () => {
    mockDb = awardFakeDb(tables({ league_player_stat_snapshot: [], league_standings_snapshot: [] }));
    const result = await loadLeagueAwardsPublic(mockDb.db, LEAGUE, true);
    expect(result.seasons[0].champion).toEqual({ teamName: 'Mudcats', teamId: null, note: '18-4' });
    expect(result.seasons[0].awards[0].winners[0]).toMatchObject({
      name: 'Derek Chen',
      playerId: null,
      teamName: 'Mudcats',
      teamId: null,
    });
  });

  it('should link a team from its team stats row when it has no standings row that season', async () => {
    mockDb = awardFakeDb(
      tables({
        league_standings_snapshot: [],
        league_team_stat_snapshot: [{ league_id: LEAGUE, season: '2025 Summer', team_id: TEAM_A }],
      }),
    );
    const result = await loadLeagueAwardsPublic(mockDb.db, LEAGUE, true);
    expect(result.seasons[0].champion?.teamId).toBe(TEAM_A);
  });

  it('should link a league-owned team with a record that season and not a historical one', async () => {
    mockDb = awardFakeDb(
      tables({
        league_award_winners: [
          winner('w1', { award_id: CHAMPION, opponent_team_id: 'opp-owned', team_name: 'Wolves' }),
          winner('w22', { award_id: SPORTS, opponent_team_id: HIST, team_name: 'Eastside Expos' }),
        ],
        opponent_teams: [
          { id: 'opp-owned', name: 'Wolves', league_id: LEAGUE, linked_team_id: null, is_historical: false },
          { id: HIST, name: 'Eastside Expos', league_id: LEAGUE, linked_team_id: null, is_historical: true },
        ],
        league_standings_snapshot: [
          { league_id: LEAGUE, season: '2025 Summer', team_id: null, opponent_team_id: 'opp-owned' },
          { league_id: LEAGUE, season: '2025 Summer', team_id: null, opponent_team_id: HIST },
        ],
      }),
    );
    const result = await loadLeagueAwardsPublic(mockDb.db, LEAGUE, true);
    expect(result.seasons[0].champion).toMatchObject({ teamName: 'Wolves', teamId: 'opp-owned' });
    expect(result.seasons[0].awards[0].winners[0]).toMatchObject({ teamName: 'Eastside Expos', teamId: null });
  });

  it('should link an active league-owned member with no snapshot rows, and not a historical team', async () => {
    mockDb = awardFakeDb(
      tables({
        league_award_winners: [
          winner('w1', { award_id: CHAMPION, opponent_team_id: 'opp-owned', team_name: 'Wolves' }),
          winner('w22', { award_id: SPORTS, opponent_team_id: HIST, team_name: 'Eastside Expos' }),
        ],
        opponent_teams: [
          { id: 'opp-owned', name: 'Wolves', league_id: LEAGUE, linked_team_id: null, is_historical: false },
          { id: HIST, name: 'Eastside Expos', league_id: LEAGUE, linked_team_id: null, is_historical: true },
        ],
        league_members: [{ league_id: LEAGUE, team_id: null, opponent_team_id: 'opp-owned', division_id: null, is_active: true }],
        league_standings_snapshot: [],
      }),
    );
    const result = await loadLeagueAwardsPublic(mockDb.db, LEAGUE, true);
    expect(result.seasons[0].champion).toMatchObject({ teamName: 'Wolves', teamId: 'opp-owned' });
    expect(result.seasons[0].awards[0].winners[0]).toMatchObject({ teamName: 'Eastside Expos', teamId: null });
  });

  it('should link an active app team with no snapshot rows', async () => {
    mockDb = awardFakeDb(
      tables({
        league_members: [{ league_id: LEAGUE, team_id: TEAM_A, opponent_team_id: null, division_id: null, is_active: true }],
        league_standings_snapshot: [],
      }),
    );
    const result = await loadLeagueAwardsPublic(mockDb.db, LEAGUE, true);
    expect(result.seasons[0].champion?.teamId).toBe(TEAM_A);
  });

  it('should report a failed league teams read and fall back to the per-season rule', async () => {
    mockReportError.mockClear();
    mockDb = awardFakeDb(tables(), { errors: { 'league_members:select': { message: 'boom' } } });
    const result = await loadLeagueAwardsPublic(mockDb.db, LEAGUE, true);
    expect(mockReportError).toHaveBeenCalledWith('league.teams', expect.anything(), expect.anything());
    expect(result.seasons[0].champion?.teamId).toBe(TEAM_A); // standing row in 2025 Summer
    expect(result.seasons[1].champion?.teamId).toBeNull();
  });

  it('should show a deleted player by the copied name with no link', async () => {
    mockDb = awardFakeDb(
      tables({
        league_award_winners: [
          winner('w22', { award_id: MVP, player_id: null, player_name: 'Ana Ruiz', opponent_team_id: HIST, team_name: 'Old Expos' }),
        ],
      }),
    );
    const result = await loadLeagueAwardsPublic(mockDb.db, LEAGUE, false);
    expect(result.seasons[0].awards[0].winners[0]).toEqual({
      id: 'w22',
      name: 'Ana R.',
      playerId: null,
      teamName: 'Eastside Expos',
      teamId: null,
      note: '',
    });
  });
});

describe('getLeagueAwardsData', () => {
  it('should answer blocked for a signed-in-only league and a signed-out viewer', async () => {
    const t = tables();
    t.leagues[0].visibility = 'signed_in';
    mockDb = awardFakeDb(t);
    await expect(getLeagueAwardsData('valley', false)).resolves.toEqual({ blocked: true, league: { name: 'Valley League' } });
    expect((await getLeagueAwardsData('valley', true)) as { awards?: unknown }).toHaveProperty('awards');
  });

  it('should answer not found for an unknown league', async () => {
    mockDb = awardFakeDb(tables());
    await expect(getLeagueAwardsData('nope', false)).resolves.toEqual({ notFound: true });
  });
});
