import {
  addAwardSeason,
  clearLeagueChampion,
  removeAwardSeason,
  removeAwardWinner,
  saveAwardWinner,
  setLeagueChampion,
} from '../league-award-winners';
import { awardFakeDb, type FakeError, type Row } from './award-fake-db';

jest.mock('../authorize', () => ({ authorizeLeagueStaff: jest.fn() }));
jest.mock('@/lib/errors/report-error', () => ({ reportError: jest.fn() }));
jest.mock('../../league-players/known-league-players', () => ({
  loadKnownLeagueTeams: jest.fn(),
  loadKnownLeaguePlayers: jest.fn(),
}));

const { authorizeLeagueStaff } = jest.requireMock('../authorize') as { authorizeLeagueStaff: jest.Mock };
const known = jest.requireMock('../../league-players/known-league-players') as {
  loadKnownLeagueTeams: jest.Mock;
  loadKnownLeaguePlayers: jest.Mock;
};

const LEAGUE = '11111111-1111-4111-8111-111111111111';
const CHAMPION = '22222222-2222-4222-8222-000000000000';
const MVP = '22222222-2222-4222-8222-000000000001';
const SPORTS = '22222222-2222-4222-8222-000000000002';
const TEAM_A = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001';
const TEAM_B = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000002';
const STRANGER_TEAM = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000099';
const HIST = 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001';
const P1 = 'cccccccc-cccc-4ccc-8ccc-000000000001';
const STRANGER_PLAYER = 'cccccccc-cccc-4ccc-8ccc-000000000099';
const WINNER = 'dddddddd-dddd-4ddd-8ddd-000000000001';

const award = (id: string, overrides: Row = {}): Row => ({
  id,
  league_id: LEAGUE,
  name: 'MVP',
  recipient: 'player',
  is_champion: false,
  sort_order: 0,
  updated_at: `v-${id}`,
  ...overrides,
});

function tables(overrides: Record<string, Row[]> = {}): Record<string, Row[]> {
  return {
    leagues: [{ id: LEAGUE, name: 'L', current_season: '2026 Summer', setup_completed_at: '2026-01-01T00:00:00Z' }],
    league_awards: [
      award(CHAMPION, { name: 'League Champion', recipient: 'team', is_champion: true }),
      award(MVP),
      award(SPORTS, { name: 'Sportsmanship', recipient: 'team', sort_order: 1 }),
    ],
    league_award_winners: [],
    league_award_seasons: [{ id: 's1', league_id: LEAGUE, season: '2015 Summer' }],
    league_player_stat_snapshot: [],
    league_standings_snapshot: [],
    players: [],
    teams: [],
    opponent_teams: [],
    ...overrides,
  };
}

const seasonsRpc = (errorFor?: Record<string, FakeError>) => (name: string) => {
  if (name === 'league_snapshot_seasons') {
    return { data: [{ season: '2025 Summer', has_live_play: true, has_import: false }], error: null };
  }
  return { data: null, error: errorFor?.[name] ?? null };
};

beforeEach(() => {
  authorizeLeagueStaff
    .mockReset()
    .mockResolvedValue({ ok: true, data: { league: { id: LEAGUE, name: 'L' }, role: 'league_admin', isLeagueAdmin: true } });
  known.loadKnownLeagueTeams.mockReset().mockResolvedValue({
    ok: true,
    data: {
      teams: [
        { id: TEAM_A, name: 'Mudcats', kind: 'team' },
        { id: TEAM_B, name: 'River Hawks', kind: 'team' },
      ],
      historicalTeams: [{ id: HIST, name: 'Eastside Expos', kind: 'opponent' }],
      activeAppTeamIds: new Set([TEAM_A, TEAM_B]),
    },
  });
  known.loadKnownLeaguePlayers.mockReset().mockResolvedValue({
    ok: true,
    data: new Map([
      [
        P1,
        {
          playerId: P1,
          firstName: 'Derek',
          lastName: 'Chen',
          jerseyNumber: 7,
          onRoster: true,
          teamId: TEAM_A,
          teamName: 'Mudcats',
          importedOnly: false,
        },
      ],
    ]),
  });
});

const champion = (overrides: Record<string, unknown> = {}) => ({
  leagueId: LEAGUE,
  season: '2025 Summer',
  team: { kind: 'team', teamId: TEAM_A },
  note: '18-4',
  ...overrides,
});

describe('setLeagueChampion', () => {
  it('should enter a champion with the team name copied', async () => {
    const fake = awardFakeDb(tables(), { rpc: seasonsRpc() });
    const result = await setLeagueChampion(fake.db, 'actor', champion());
    expect(result.ok).toBe(true);
    expect(fake.tables.league_award_winners[0]).toMatchObject({
      league_id: LEAGUE,
      award_id: CHAMPION,
      season: '2025 Summer',
      team_id: TEAM_A,
      opponent_team_id: null,
      team_name: 'Mudcats',
      player_id: null,
      player_name: '',
      note: '18-4',
      created_by: 'actor',
    });
  });

  it('should refuse a second champion for a season (unique violation) instead of overwriting the first', async () => {
    const fake = awardFakeDb(tables(), {
      rpc: seasonsRpc(),
      errors: {
        'league_award_winners:insert': {
          code: '23505',
          message: 'duplicate key value violates unique constraint "league_award_winners_one_champion"',
        },
      },
    });
    expect(await setLeagueChampion(fake.db, 'actor', champion())).toEqual({
      ok: false,
      code: 'conflict',
      error: "Another admin just entered this season's champion. Reload to see it.",
    });
  });

  it('should change a champion only with the version the form opened', async () => {
    const existing: Row = {
      id: WINNER,
      league_id: LEAGUE,
      award_id: CHAMPION,
      season: '2025 Summer',
      team_id: TEAM_A,
      opponent_team_id: null,
      team_name: 'Mudcats',
      player_id: null,
      note: '',
      updated_at: 'v1',
    };
    const fake = awardFakeDb(tables({ league_award_winners: [existing] }), { rpc: seasonsRpc() });
    expect(
      await setLeagueChampion(fake.db, 'a', champion({ team: { kind: 'opponent', opponentTeamId: HIST }, expectedUpdatedAt: 'old' })),
    ).toEqual({
      ok: false,
      code: 'conflict',
      error: 'Someone else changed this since you opened it. Reload the page and try again.',
    });
    expect(
      await setLeagueChampion(fake.db, 'a', champion({ team: { kind: 'opponent', opponentTeamId: HIST }, expectedUpdatedAt: 'v1' })),
    ).toEqual({ ok: true, data: { id: WINNER } });
    expect(fake.tables.league_award_winners[0]).toMatchObject({
      team_id: null,
      opponent_team_id: HIST,
      team_name: 'Eastside Expos',
    });
  });

  it('should clear a champion only with the version the form opened', async () => {
    const existing: Row = { id: WINNER, league_id: LEAGUE, award_id: CHAMPION, season: '2025 Summer', updated_at: 'v1' };
    const fake = awardFakeDb(tables({ league_award_winners: [existing] }), { rpc: seasonsRpc() });
    expect((await clearLeagueChampion(fake.db, 'a', { leagueId: LEAGUE, season: '2025 Summer', expectedUpdatedAt: 'old' })).ok).toBe(
      false,
    );
    expect(fake.tables.league_award_winners).toHaveLength(1);
    expect(await clearLeagueChampion(fake.db, 'a', { leagueId: LEAGUE, season: '2025 Summer', expectedUpdatedAt: 'v1' })).toEqual({
      ok: true,
      data: null,
    });
    expect(fake.tables.league_award_winners).toHaveLength(0);
  });

  it("should refuse a season, team or player the league doesn't have", async () => {
    const fake = awardFakeDb(tables(), { rpc: seasonsRpc() });
    expect(await setLeagueChampion(fake.db, 'a', champion({ season: '1999 Summer' }))).toEqual({
      ok: false,
      code: 'invalid',
      error: "That season isn't one of the league's seasons.",
    });
    expect(await setLeagueChampion(fake.db, 'a', champion({ team: { kind: 'team', teamId: STRANGER_TEAM } }))).toEqual({
      ok: false,
      code: 'invalid',
      error: "That team isn't in this league.",
    });
    expect(
      await saveAwardWinner(fake.db, 'a', {
        leagueId: LEAGUE,
        awardId: MVP,
        season: '2025 Summer',
        playerId: STRANGER_PLAYER,
        team: { kind: 'team', teamId: TEAM_A },
      }),
    ).toEqual({ ok: false, code: 'invalid', error: "That player isn't in this league." });
    expect(fake.tables.league_award_winners).toHaveLength(0);
  });
});

describe('saveAwardWinner', () => {
  const mvp = (overrides: Record<string, unknown> = {}) => ({
    leagueId: LEAGUE,
    awardId: MVP,
    season: '2025 Summer',
    playerId: P1,
    team: { kind: 'team', teamId: TEAM_B },
    note: '.412, 9 HR',
    ...overrides,
  });

  it("should copy the player's and team's names onto the winner", async () => {
    const fake = awardFakeDb(tables(), { rpc: seasonsRpc() });
    expect((await saveAwardWinner(fake.db, 'actor', mvp())).ok).toBe(true);
    expect(fake.tables.league_award_winners[0]).toMatchObject({
      award_id: MVP,
      player_id: P1,
      player_name: 'Derek Chen',
      team_name: 'River Hawks',
      note: '.412, 9 HR',
    });
  });

  it('should default nothing on the server: the team sent is the team saved', async () => {
    const fake = awardFakeDb(tables(), { rpc: seasonsRpc() });
    await saveAwardWinner(fake.db, 'actor', mvp());
    expect(fake.tables.league_award_winners[0]).toMatchObject({ team_id: TEAM_B, opponent_team_id: null });
  });

  it('should refuse a team award winner that names a player, and a player award without one', async () => {
    const fake = awardFakeDb(tables(), { rpc: seasonsRpc() });
    expect(await saveAwardWinner(fake.db, 'a', mvp({ awardId: SPORTS }))).toEqual({
      ok: false,
      code: 'invalid',
      error: 'A team award goes to a team, not a player.',
    });
    expect(await saveAwardWinner(fake.db, 'a', mvp({ playerId: null }))).toEqual({
      ok: false,
      code: 'invalid',
      error: 'Choose a player.',
    });
    expect(fake.tables.league_award_winners).toHaveLength(0);
  });

  it('should name the season when a player or team already has the award', async () => {
    const fakePlayer = awardFakeDb(tables(), {
      rpc: seasonsRpc(),
      errors: { 'league_award_winners:insert': { code: '23505', message: 'violates "league_award_winners_player_once"' } },
    });
    expect(await saveAwardWinner(fakePlayer.db, 'a', mvp())).toEqual({
      ok: false,
      code: 'conflict',
      error: 'That player already has this award for 2025 Summer.',
    });
    const fakeTeam = awardFakeDb(tables(), {
      rpc: seasonsRpc(),
      errors: { 'league_award_winners:insert': { code: '23505', message: 'violates "league_award_winners_team_once"' } },
    });
    expect(await saveAwardWinner(fakeTeam.db, 'a', mvp({ awardId: SPORTS, playerId: null }))).toEqual({
      ok: false,
      code: 'conflict',
      error: 'That team already has this award for 2025 Summer.',
    });
  });

  it('should refuse a stale winner edit and remove', async () => {
    const existing: Row = { id: WINNER, league_id: LEAGUE, award_id: MVP, season: '2025 Summer', updated_at: 'v1' };
    const fake = awardFakeDb(tables({ league_award_winners: [existing] }), { rpc: seasonsRpc() });
    const stale = {
      ok: false,
      code: 'conflict',
      error: 'Someone else changed this since you opened it. Reload the page and try again.',
    };
    expect(await saveAwardWinner(fake.db, 'a', mvp({ id: WINNER, expectedUpdatedAt: 'old' }))).toEqual(stale);
    expect(await removeAwardWinner(fake.db, 'a', { leagueId: LEAGUE, id: WINNER, expectedUpdatedAt: 'old' })).toEqual(stale);
    expect(await saveAwardWinner(fake.db, 'a', mvp({ id: WINNER, expectedUpdatedAt: 'v1' }))).toEqual({
      ok: true,
      data: { id: WINNER },
    });
    const version = fake.tables.league_award_winners[0].updated_at as string;
    expect(await removeAwardWinner(fake.db, 'a', { leagueId: LEAGUE, id: WINNER, expectedUpdatedAt: version })).toEqual({
      ok: true,
      data: null,
    });
    expect(fake.tables.league_award_winners).toHaveLength(0);
  });
});

describe('added seasons', () => {
  it('should add a season and refuse one the league already has in any case', async () => {
    const fake = awardFakeDb(tables(), { rpc: seasonsRpc() });
    expect(await addAwardSeason(fake.db, 'a', { leagueId: LEAGUE, season: '2014 Summer' })).toEqual({ ok: true, data: null });
    expect(fake.tables.league_award_seasons.map((s) => s.season)).toContain('2014 Summer');
    expect(await addAwardSeason(fake.db, 'a', { leagueId: LEAGUE, season: '2025 summer' })).toEqual({
      ok: false,
      code: 'conflict',
      error: 'The league already has a season called “2025 summer”.',
    });
  });

  it('should map a racing duplicate (23505) to the same message', async () => {
    const fake = awardFakeDb(tables(), {
      rpc: seasonsRpc(),
      errors: { 'league_award_seasons:insert': { code: '23505', message: 'violates "league_award_seasons_league_season_key"' } },
    });
    expect(await addAwardSeason(fake.db, 'a', { leagueId: LEAGUE, season: '2013 Summer' })).toEqual({
      ok: false,
      code: 'conflict',
      error: 'The league already has a season called “2013 Summer”.',
    });
  });

  it('should remove only a season added here, and only while it has no winners', async () => {
    const fake = awardFakeDb(
      tables({
        league_award_winners: [{ id: WINNER, league_id: LEAGUE, award_id: CHAMPION, season: '2015 Summer' }],
      }),
      { rpc: seasonsRpc() },
    );
    expect(await removeAwardSeason(fake.db, 'a', { leagueId: LEAGUE, season: '2025 Summer' })).toEqual({
      ok: false,
      code: 'conflict',
      error: 'Only seasons added here can be removed.',
    });
    expect(await removeAwardSeason(fake.db, 'a', { leagueId: LEAGUE, season: '2015 Summer' })).toEqual({
      ok: false,
      code: 'conflict',
      error: "Remove this season's winners before removing the season.",
    });
    fake.tables.league_award_winners = [];
    expect(await removeAwardSeason(fake.db, 'a', { leagueId: LEAGUE, season: '2015 Summer' })).toEqual({ ok: true, data: null });
    expect(fake.tables.league_award_seasons).toHaveLength(0);
  });

  it("should refuse every write for a league that hasn't finished setup", async () => {
    const t = tables();
    t.leagues[0].setup_completed_at = null;
    const fake = awardFakeDb(t, { rpc: seasonsRpc() });
    const refused = { ok: false, code: 'conflict', error: 'Finish setting up the league first.' };
    expect(await addAwardSeason(fake.db, 'a', { leagueId: LEAGUE, season: '2014 Summer' })).toEqual(refused);
    expect(await setLeagueChampion(fake.db, 'a', champion())).toEqual(refused);
  });
});
