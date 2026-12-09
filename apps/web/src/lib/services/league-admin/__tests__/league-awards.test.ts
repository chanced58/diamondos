import { deleteLeagueAward, loadLeagueAwardsAdmin, moveLeagueAward, saveLeagueAward } from '../league-awards';
import { awardFakeDb, type Row } from './award-fake-db';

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
const CY = '22222222-2222-4222-8222-000000000002';
const TEAM_A = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001';
const TEAM_GONE = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000009';
const HIST = 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001';
const ROSTER_RECORD = 'bbbbbbbb-bbbb-4bbb-8bbb-000000000002';
const P1 = 'cccccccc-cccc-4ccc-8ccc-000000000001';
const P_OLD = 'cccccccc-cccc-4ccc-8ccc-000000000002';

const ADMIN = { ok: true, data: { league: { id: LEAGUE, name: 'L' }, role: 'league_admin', isLeagueAdmin: true } };

const award = (id: string, overrides: Row = {}): Row => ({
  id,
  league_id: LEAGUE,
  name: 'MVP',
  description: '',
  recipient: 'player',
  is_champion: false,
  sort_order: 0,
  updated_at: `v-${id}`,
  created_at: '2027-01-01T00:00:00Z',
  ...overrides,
});

function baseTables(overrides: Record<string, Row[]> = {}): Record<string, Row[]> {
  return {
    leagues: [{ id: LEAGUE, name: 'L', current_season: '2026 Summer', setup_completed_at: '2026-01-01T00:00:00Z' }],
    league_awards: [
      award(CY, { name: 'Cy Young', sort_order: 1 }),
      award(CHAMPION, { name: 'League Champion', recipient: 'team', is_champion: true }),
      award(MVP, { name: 'MVP', sort_order: 0 }),
    ],
    league_award_winners: [],
    league_award_seasons: [],
    league_player_stat_snapshot: [],
    league_standings_snapshot: [],
    players: [],
    teams: [],
    opponent_teams: [],
    ...overrides,
  };
}

beforeEach(() => {
  authorizeLeagueStaff.mockReset().mockResolvedValue(ADMIN);
  known.loadKnownLeagueTeams.mockReset().mockResolvedValue({
    ok: true,
    data: {
      teams: [{ id: TEAM_A, name: 'Mudcats', kind: 'team' }],
      historicalTeams: [{ id: HIST, name: 'Eastside Expos', kind: 'opponent' }],
      activeAppTeamIds: new Set([TEAM_A]),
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
          onRoster: false,
          teamId: TEAM_A,
          teamName: 'Mudcats',
          importedOnly: false,
        },
      ],
    ]),
  });
});

describe('league award authorization', () => {
  it('should refuse a league manager and a stranger, and admit a platform admin', async () => {
    const fake = awardFakeDb(baseTables());
    authorizeLeagueStaff.mockResolvedValueOnce({ ok: false, code: 'forbidden', error: 'Only league admins can do that.' });
    expect(await saveLeagueAward(fake.db, 'manager', { leagueId: LEAGUE, name: 'MVP 2', recipient: 'player' })).toEqual({
      ok: false,
      code: 'forbidden',
      error: 'Only league admins can do that.',
    });
    authorizeLeagueStaff.mockResolvedValueOnce({ ok: false, code: 'not_found', error: 'League not found.' });
    expect((await loadLeagueAwardsAdmin(fake.db, 'stranger', { leagueId: LEAGUE })).ok).toBe(false);
    authorizeLeagueStaff.mockResolvedValueOnce({ ...ADMIN, data: { ...ADMIN.data, role: 'platform_admin' } });
    expect((await loadLeagueAwardsAdmin(fake.db, 'platform', { leagueId: LEAGUE })).ok).toBe(true);
    for (const call of authorizeLeagueStaff.mock.calls) {
      expect(call[3]).toEqual({ requireAdmin: true, allowPlatformAdmin: true });
    }
  });

  it("should refuse every write for a league that hasn't finished setup", async () => {
    const tables = baseTables();
    tables.leagues[0].setup_completed_at = null;
    const fake = awardFakeDb(tables);
    const refused = { ok: false, code: 'conflict', error: 'Finish setting up the league first.' };
    expect(await saveLeagueAward(fake.db, 'a', { leagueId: LEAGUE, name: 'Gold Glove', recipient: 'player' })).toEqual(
      refused,
    );
    expect(await deleteLeagueAward(fake.db, 'a', { leagueId: LEAGUE, id: MVP })).toEqual(refused);
    expect(await moveLeagueAward(fake.db, 'a', { leagueId: LEAGUE, id: MVP, direction: 'up' })).toEqual(refused);
    const view = await loadLeagueAwardsAdmin(fake.db, 'a', { leagueId: LEAGUE });
    expect(view.ok && view.data.setupComplete).toBe(false);
    expect(fake.rpcCalls.filter(([name]) => name !== 'league_snapshot_seasons')).toEqual([]);
  });
});

describe('saveLeagueAward', () => {
  it('should create an award through insert_league_award with the trimmed name', async () => {
    const fake = awardFakeDb(baseTables(), { rpc: () => ({ data: 'new-award', error: null }) });
    const result = await saveLeagueAward(fake.db, 'actor', {
      leagueId: LEAGUE,
      name: '  Gold Glove ',
      description: ' Best glove ',
      recipient: 'player',
    });
    expect(result).toEqual({ ok: true, data: { id: 'new-award' } });
    expect(fake.rpcCalls).toEqual([
      [
        'insert_league_award',
        { p_league_id: LEAGUE, p_name: 'Gold Glove', p_description: 'Best glove', p_recipient: 'player', p_actor: 'actor' },
      ],
    ]);
  });

  it('should map award_limit_reached to the 30-award message', async () => {
    const fake = awardFakeDb(baseTables(), {
      rpc: () => ({ data: null, error: { code: 'P0001', message: 'limit', hint: 'award_limit_reached' } }),
    });
    expect(await saveLeagueAward(fake.db, 'a', { leagueId: LEAGUE, name: 'X', recipient: 'team' })).toEqual({
      ok: false,
      code: 'conflict',
      error: 'A league can have at most 30 awards. Delete one first.',
    });
  });

  it('should map a case-only duplicate name (23505 league_awards_league_name_key) to the duplicate-name message', async () => {
    const fake = awardFakeDb(baseTables(), {
      rpc: () => ({
        data: null,
        error: { code: '23505', message: 'duplicate key value violates unique constraint "league_awards_league_name_key"' },
      }),
    });
    expect(await saveLeagueAward(fake.db, 'a', { leagueId: LEAGUE, name: 'mvp', recipient: 'player' })).toEqual({
      ok: false,
      code: 'conflict',
      error: 'The league already has an award called “mvp”.',
    });
  });

  it('should map a recipient change on a won award to the locked message', async () => {
    const fake = awardFakeDb(baseTables(), {
      errors: {
        'league_awards:update': { code: 'P0001', message: 'locked', hint: 'award_recipient_locked' },
      },
    });
    const result = await saveLeagueAward(fake.db, 'a', {
      leagueId: LEAGUE,
      id: MVP,
      name: 'MVP',
      recipient: 'team',
      expectedUpdatedAt: `v-${MVP}`,
    });
    expect(result).toEqual({ ok: false, code: 'conflict', error: "An award's “Given to” can't change once it has winners." });
  });

  it('should refuse an edit whose expectedUpdatedAt is stale', async () => {
    const fake = awardFakeDb(baseTables());
    const result = await saveLeagueAward(fake.db, 'a', {
      leagueId: LEAGUE,
      id: MVP,
      name: 'Most Valuable',
      recipient: 'player',
      expectedUpdatedAt: 'old',
    });
    expect(result).toEqual({
      ok: false,
      code: 'conflict',
      error: 'Someone else changed this since you opened it. Reload the page and try again.',
    });
    expect(fake.tables.league_awards.find((a) => a.id === MVP)?.name).toBe('MVP');
  });

  it('should save an edit with a current expectedUpdatedAt', async () => {
    const fake = awardFakeDb(baseTables());
    const result = await saveLeagueAward(fake.db, 'a', {
      leagueId: LEAGUE,
      id: MVP,
      name: 'Most Valuable',
      description: 'Best overall',
      recipient: 'player',
      expectedUpdatedAt: `v-${MVP}`,
    });
    expect(result).toEqual({ ok: true, data: { id: MVP } });
    expect(fake.tables.league_awards.find((a) => a.id === MVP)).toMatchObject({
      name: 'Most Valuable',
      description: 'Best overall',
    });
  });

  it('should refuse editing, deleting or moving the champion', async () => {
    const fake = awardFakeDb(baseTables());
    const refused = { ok: false, code: 'conflict', error: "League Champion is built in and can't be changed or deleted." };
    expect(
      await saveLeagueAward(fake.db, 'a', {
        leagueId: LEAGUE,
        id: CHAMPION,
        name: 'Champs',
        recipient: 'team',
        expectedUpdatedAt: `v-${CHAMPION}`,
      }),
    ).toEqual(refused);
    expect(await deleteLeagueAward(fake.db, 'a', { leagueId: LEAGUE, id: CHAMPION })).toEqual(refused);
    expect(await moveLeagueAward(fake.db, 'a', { leagueId: LEAGUE, id: CHAMPION, direction: 'down' })).toEqual(refused);
    expect(fake.tables.league_awards).toHaveLength(3);
  });

  it('should delete a custom award and move one through move_league_award', async () => {
    const fake = awardFakeDb(baseTables());
    expect(await deleteLeagueAward(fake.db, 'a', { leagueId: LEAGUE, id: CY })).toEqual({ ok: true, data: null });
    expect(fake.tables.league_awards.map((a) => a.id)).not.toContain(CY);
    expect(await moveLeagueAward(fake.db, 'a', { leagueId: LEAGUE, id: MVP, direction: 'down' })).toEqual({
      ok: true,
      data: null,
    });
    expect(fake.rpcCalls).toContainEqual(['move_league_award', { p_award_id: MVP, p_direction: 'down' }]);
  });
});

describe('loadLeagueAwardsAdmin', () => {
  function viewTables(): Record<string, Row[]> {
    return baseTables({
      league_award_winners: [
        {
          id: 'w1',
          league_id: LEAGUE,
          award_id: MVP,
          season: '2025 Summer',
          player_id: P1,
          player_name: 'Derek Chen',
          team_id: TEAM_A,
          opponent_team_id: null,
          team_name: 'Mudcats',
          note: '.412',
          created_at: '2027-01-02T00:00:00Z',
          updated_at: 'vw1',
        },
        {
          id: 'w0',
          league_id: LEAGUE,
          award_id: CHAMPION,
          season: '2024 Summer',
          player_id: null,
          player_name: '',
          team_id: null,
          opponent_team_id: null,
          team_name: 'Old Gone Team',
          note: '',
          created_at: '2027-01-01T00:00:00Z',
          updated_at: 'vw0',
        },
      ],
      league_player_stat_snapshot: [
        { league_id: LEAGUE, season: '2025 Summer', player_id: P1, team_id: TEAM_A, opponent_team_id: null, scope: 'season', first_name: 'Derek', last_name: 'Chen', team_name: 'Mudcats' },
        { league_id: LEAGUE, season: '2023 Summer', player_id: P1, team_id: TEAM_GONE, opponent_team_id: null, scope: 'season', first_name: 'Derek', last_name: 'Chen', team_name: 'Removed Rays' },
        { league_id: LEAGUE, season: '2023 Summer', player_id: P_OLD, team_id: null, opponent_team_id: HIST, scope: 'season', first_name: 'Old', last_name: 'Timer', team_name: 'Eastside Expos' },
      ],
      league_standings_snapshot: [
        { league_id: LEAGUE, season: '2023 Summer', team_id: null, opponent_team_id: ROSTER_RECORD, team_name: 'Roster Record' },
      ],
      teams: [
        { id: TEAM_A, name: 'Mudcats' },
        { id: TEAM_GONE, name: 'Removed Rays' },
      ],
      opponent_teams: [
        { id: HIST, name: 'Eastside Expos', linked_team_id: null },
        { id: ROSTER_RECORD, name: 'Roster Record', linked_team_id: TEAM_A },
      ],
      players: [
        { id: P1, first_name: 'Derek', last_name: 'Chen', jersey_number: 7, is_guest_only: false },
        { id: P_OLD, first_name: 'Old', last_name: 'Timer', jersey_number: null, is_guest_only: false },
      ],
    });
  }
  const seasonsRpc = () => ({
    data: [
      { season: '2025 Summer', has_live_play: true, has_import: false },
      { season: '2023 Summer', has_live_play: false, has_import: true },
    ],
    error: null,
  });

  it('should list the champion first, then custom awards by sort_order, with winner counts', async () => {
    const fake = awardFakeDb(viewTables(), { rpc: seasonsRpc });
    const result = await loadLeagueAwardsAdmin(fake.db, 'a', { leagueId: LEAGUE });
    if (!result.ok) throw new Error(result.error);
    expect(result.data.awards.map((a) => [a.name, a.winnerCount])).toEqual([
      ['League Champion', 1],
      ['MVP', 1],
      ['Cy Young', 0],
    ]);
    expect(result.data.winners.map((w) => w.id)).toEqual(['w0', 'w1']);
    expect(result.data.winners[0]).toMatchObject({ team: null, teamName: 'Old Gone Team' });
    expect(result.data.winners[1]).toMatchObject({
      playerName: 'Derek Chen',
      jerseyNumber: 7,
      team: { kind: 'team', teamId: TEAM_A },
    });
    expect(result.data.seasons.map((s) => s.season)).toEqual(['2026 Summer', '2025 Summer', '2024 Summer', '2023 Summer']);
    expect(result.data.missingChampionSeasons).toEqual(['2025 Summer', '2023 Summer']);
    expect(result.data.setupComplete).toBe(true);
  });

  it('should offer a team removed from the league when it is on a snapshot row, under Past teams, and never a roster record', async () => {
    const fake = awardFakeDb(viewTables(), { rpc: seasonsRpc });
    const result = await loadLeagueAwardsAdmin(fake.db, 'a', { leagueId: LEAGUE });
    if (!result.ok) throw new Error(result.error);
    expect(result.data.teams).toEqual(
      expect.arrayContaining([
        { ref: { kind: 'team', teamId: TEAM_A }, name: 'Mudcats', group: 'league' },
        { ref: { kind: 'opponent', opponentTeamId: HIST }, name: 'Eastside Expos', group: 'past' },
        { ref: { kind: 'team', teamId: TEAM_GONE }, name: 'Removed Rays', group: 'past' },
      ]),
    );
    expect(result.data.teams).toHaveLength(3);
  });

  it('should give each player the team of their snapshot line per season', async () => {
    const fake = awardFakeDb(viewTables(), { rpc: seasonsRpc });
    const result = await loadLeagueAwardsAdmin(fake.db, 'a', { leagueId: LEAGUE });
    if (!result.ok) throw new Error(result.error);
    const derek = result.data.players.find((p) => p.playerId === P1);
    expect(derek).toMatchObject({
      name: 'Derek Chen',
      currentTeam: { kind: 'team', teamId: TEAM_A },
      seasonTeams: { '2025 Summer': { kind: 'team', teamId: TEAM_A }, '2023 Summer': { kind: 'team', teamId: TEAM_GONE } },
    });
    const old = result.data.players.find((p) => p.playerId === P_OLD);
    expect(old).toMatchObject({ name: 'Old Timer', currentTeam: null, seasonTeams: { '2023 Summer': { kind: 'opponent', opponentTeamId: HIST } } });
  });
});
