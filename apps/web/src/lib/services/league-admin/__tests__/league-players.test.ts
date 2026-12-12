import {
  createLeaguePlayer,
  listHistoricalLeaguePlayers,
  loadLeaguePlayer,
  registerHistoricalLeaguePlayer,
  loadHistoricalLeaguePlayer,
  loadLeaguePlayers,
  releaseLeaguePlayer,
  updateHistoricalLeaguePlayer,
  transferLeaguePlayer,
} from '../league-players';
import { fakeDb, type FakeCall, type FakeResult } from '../../__tests__/fake-db';
import { recomputeLeagueSnapshot } from '@/lib/league-snapshot/recompute';
import { rebuildImportedSeasonSnapshot } from '@/lib/league-snapshot/imported/rebuild-imported';
import { reportError } from '@/lib/errors/report-error';

jest.mock('@/lib/league-snapshot/recompute', () => ({ recomputeLeagueSnapshot: jest.fn() }));
jest.mock('@/lib/league-snapshot/imported/rebuild-imported', () => ({ rebuildImportedSeasonSnapshot: jest.fn() }));
jest.mock('@/lib/errors/report-error', () => ({ reportError: jest.fn() }));

const recompute = recomputeLeagueSnapshot as jest.Mock;
const rebuildImported = rebuildImportedSeasonSnapshot as jest.Mock;
const reportErrorMock = reportError as jest.Mock;

const LEAGUE = '11111111-1111-4111-8111-111111111111';
const PLAYER = '22222222-2222-4222-8222-222222222222';
const TEAM = '33333333-3333-4333-8333-333333333333';
const OTHER_TEAM = '44444444-4444-4444-8444-444444444444';

const staff = (role: string | null): FakeResult => ({
  data: role ? { role, leagues: { id: LEAGUE, name: 'Valley League' } } : null,
});
const members = {
  data: [
    { team_id: TEAM, opponent_team_id: null, is_active: true, division_id: 'd1', teams: { name: 'Hawks' } },
    { team_id: OTHER_TEAM, opponent_team_id: null, is_active: true, division_id: null, teams: { name: 'Eagles' } },
    { team_id: null, opponent_team_id: 'o1', is_active: true, division_id: null, teams: null },
    { team_id: 'inactive', opponent_team_id: null, is_active: false, division_id: null, teams: { name: 'Gone' } },
  ],
};

/** fakeDb with an `rpc` stub that answers `rpcResult` and records its calls. */
function withRpc(results: Parameters<typeof fakeDb>[0], rpcResult: FakeResult = {}) {
  const fake = fakeDb(results);
  const rpc = jest.fn().mockResolvedValue({ data: null, error: null, ...rpcResult });
  Object.assign(fake.db, { rpc });
  return { ...fake, rpc };
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('loadLeaguePlayers', () => {
  it('should list the players with their teams, the league’s active platform teams and divisions', async () => {
    const { db, calls } = withRpc({
      'league_staff.select': staff('league_manager'),
      'league_players.select': {
        data: [
          { player: { id: PLAYER, first_name: 'Sam', last_name: 'Lee', jersey_number: 7, primary_position: 'pitcher', team_id: TEAM, team: { name: 'Hawks' } } },
          { player: { id: 'p2', first_name: 'Ava', last_name: 'Diaz', jersey_number: null, primary_position: null, team_id: null, team: null } },
        ],
      },
      'league_members.select': members,
      'league_divisions.select': { data: [{ id: 'd1', name: 'North' }] },
    });
    const result = await loadLeaguePlayers(db, 'u1', { leagueId: LEAGUE });
    expect(result).toEqual({
      ok: true,
      data: {
        league: { id: LEAGUE, name: 'Valley League' },
        canEdit: false,
        players: [
          { playerId: PLAYER, firstName: 'Sam', lastName: 'Lee', jerseyNumber: 7, primaryPosition: 'pitcher', teamId: TEAM, teamName: 'Hawks' },
          { playerId: 'p2', firstName: 'Ava', lastName: 'Diaz', jerseyNumber: null, primaryPosition: null, teamId: null, teamName: null },
        ],
        teams: [
          { teamId: OTHER_TEAM, name: 'Eagles', divisionId: null },
          { teamId: TEAM, name: 'Hawks', divisionId: 'd1' },
        ],
        divisions: [{ id: 'd1', name: 'North' }],
      },
    });
    expect(calls.find((c) => c.table === 'league_staff')?.filters).toEqual({ league_id: LEAGUE, user_id: 'u1', is_active: true });
    // Guest-only identities stay out, as on the web.
    expect(calls.find((c) => c.table === 'league_players')?.filters).toMatchObject({ league_id: LEAGUE, 'player.is_guest_only': false });
  });

  it('should hide the league from anyone who isn’t on its staff', async () => {
    const { db, calls } = withRpc({ 'league_staff.select': staff(null) });
    expect(await loadLeaguePlayers(db, 'u1', { leagueId: LEAGUE })).toMatchObject({ code: 'not_found' });
    expect(calls).toHaveLength(1);
  });
});

describe('loadLeaguePlayer', () => {
  const registration = (call: FakeCall): FakeResult => (call.filters.player_id === PLAYER ? { data: { player_id: PLAYER } } : { data: null });

  it('should return the player, their transfers and the teams to move them to', async () => {
    const { db } = withRpc({
      'league_staff.select': staff('league_admin'),
      'league_players.select': registration,
      'players.select': {
        data: {
          id: PLAYER, first_name: 'Sam', last_name: 'Lee', jersey_number: 7, date_of_birth: '2010-04-02', primary_position: 'pitcher',
          bats: 'right', throws: 'left', graduation_year: 2028, team_id: TEAM, team: [{ id: TEAM, name: 'Hawks' }],
        },
      },
      'player_transfers.select': {
        data: [{ id: 'tr1', transfer_type: 'trade', from_team: { name: 'Eagles' }, to_team: { name: 'Hawks' }, transferred_at: '2027-04-01T00:00:00Z', reason: 'Balance' }],
      },
      'league_members.select': members,
    });
    const result = await loadLeaguePlayer(db, 'u1', { leagueId: LEAGUE, playerId: PLAYER });
    expect(result.ok && result.data).toMatchObject({
      canEdit: true,
      player: { playerId: PLAYER, teamName: 'Hawks', dateOfBirth: '2010-04-02', bats: 'right', graduationYear: 2028 },
      transfers: [{ id: 'tr1', type: 'trade', fromTeamName: 'Eagles', toTeamName: 'Hawks', transferredAt: '2027-04-01T00:00:00Z', reason: 'Balance' }],
    });
  });

  it('should say not found for a player registered in another league', async () => {
    const { db, calls } = withRpc({ 'league_staff.select': staff('league_admin'), 'league_players.select': registration });
    expect(await loadLeaguePlayer(db, 'u1', { leagueId: LEAGUE, playerId: '55555555-5555-4555-8555-555555555555' })).toMatchObject({
      code: 'not_found',
    });
    expect(calls.some((c) => c.table === 'players')).toBe(false);
  });
});

describe('league player writes', () => {
  it('should refuse league managers, without calling the RPCs', async () => {
    const { db, rpc } = withRpc({ 'league_staff.select': staff('league_manager') });
    const forbidden = { code: 'forbidden', error: 'Only league admins can manage league players.' };
    expect(await createLeaguePlayer(db, 'u1', { leagueId: LEAGUE, firstName: 'A', lastName: 'B' })).toMatchObject(forbidden);
    expect(await transferLeaguePlayer(db, 'u1', { leagueId: LEAGUE, playerId: PLAYER, toTeamId: TEAM })).toMatchObject(forbidden);
    expect(await releaseLeaguePlayer(db, 'u1', { leagueId: LEAGUE, playerId: PLAYER })).toMatchObject(forbidden);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('should register a player with the actor as p_actor', async () => {
    const { db, rpc } = withRpc({ 'league_staff.select': staff('league_admin') }, { data: { id: PLAYER } });
    const result = await createLeaguePlayer(db, 'u1', { leagueId: LEAGUE, firstName: ' Sam ', lastName: 'Lee', jerseyNumber: 7, teamId: TEAM });
    expect(result).toEqual({ ok: true, data: { playerId: PLAYER } });
    expect(rpc).toHaveBeenCalledWith('fn_create_league_player', expect.objectContaining({
      p_league_id: LEAGUE,
      p_first_name: 'Sam',
      p_jersey_number: 7,
      p_team_id: TEAM,
      p_actor: 'u1',
    }));
  });

  it('should report a taken jersey on the new team as a conflict', async () => {
    const { db } = withRpc({ 'league_staff.select': staff('league_admin') }, { error: { code: '23505', message: 'duplicate key' } });
    expect(await createLeaguePlayer(db, 'u1', { leagueId: LEAGUE, firstName: 'A', lastName: 'B', jerseyNumber: 7, teamId: TEAM })).toMatchObject({
      code: 'conflict',
    });
  });

  it('should move a player, or hand back a jersey conflict to confirm', async () => {
    const moved = withRpc({ 'league_staff.select': staff('league_admin') }, { data: { id: 'tr1' } });
    expect(await transferLeaguePlayer(moved.db, 'u1', { leagueId: LEAGUE, playerId: PLAYER, toTeamId: TEAM, reason: 'Balance' })).toEqual({
      ok: true,
      data: { status: 'moved', transferId: 'tr1' },
    });
    expect(moved.rpc).toHaveBeenCalledWith('fn_transfer_player', expect.objectContaining({
      p_player_id: PLAYER,
      p_to_team_id: TEAM,
      p_reason: 'Balance',
      p_accept_jersey_clear: false,
      p_actor: 'u1',
    }));

    const clash = withRpc(
      { 'league_staff.select': staff('league_admin'), 'players.select': { data: { jersey_number: 7 } } },
      { error: { message: 'JERSEY_CONFLICT: Ava Diaz' } },
    );
    expect(await transferLeaguePlayer(clash.db, 'u1', { leagueId: LEAGUE, playerId: PLAYER, toTeamId: TEAM })).toEqual({
      ok: true,
      data: { status: 'jersey_conflict', jerseyNumber: 7, conflictingPlayerName: 'Ava Diaz' },
    });
  });

  it('should explain a player in a live game, or one already a free agent', async () => {
    const live = withRpc({ 'league_staff.select': staff('league_admin') }, { error: { message: 'IN_PROGRESS_GAME: abc' } });
    expect(await transferLeaguePlayer(live.db, 'u1', { leagueId: LEAGUE, playerId: PLAYER, toTeamId: TEAM })).toMatchObject({
      code: 'conflict',
      error: 'This player is in a game in progress. Finalize the game first.',
    });
    const free = withRpc({ 'league_staff.select': staff('league_admin') }, { error: { message: 'NOT_ON_TEAM' } });
    expect(await releaseLeaguePlayer(free.db, 'u1', { leagueId: LEAGUE, playerId: PLAYER, reason: 'Moved away' })).toMatchObject({
      code: 'conflict',
      error: 'That player is already a free agent.',
    });
    expect(free.rpc).toHaveBeenCalledWith('fn_release_player', expect.objectContaining({ p_reason: 'Moved away', p_actor: 'u1' }));
  });

  it('should refuse moving a player who plays in another league', async () => {
    const other = { error: { message: 'PLAYS_IN_OTHER_LEAGUE', code: 'P0001', hint: 'player_plays_in_other_league' } };
    const released = withRpc({ 'league_staff.select': staff('league_admin') }, other);
    expect(await releaseLeaguePlayer(released.db, 'u1', { leagueId: LEAGUE, playerId: PLAYER })).toEqual({
      ok: false,
      code: 'conflict',
      error: 'This player plays in another league.',
    });
    const traded = withRpc({ 'league_staff.select': staff('league_admin') }, other);
    expect(await transferLeaguePlayer(traded.db, 'u1', { leagueId: LEAGUE, playerId: PLAYER, toTeamId: TEAM })).toEqual({
      ok: false,
      code: 'conflict',
      error: 'This player plays in another league.',
    });
  });

  it('should hide an unexpected database error', async () => {
    const { db } = withRpc({ 'league_staff.select': staff('league_admin') }, { error: { message: 'connection reset' } });
    expect(await releaseLeaguePlayer(db, 'u1', { leagueId: LEAGUE, playerId: PLAYER })).toEqual({
      ok: false,
      code: 'failed',
      error: 'Something went wrong. Please try again.',
    });
  });
});

describe('listHistoricalLeaguePlayers', () => {
  const P = 'aaaaaaaa-0000-4000-8000-000000000001';
  const X = 'aaaaaaaa-0000-4000-8000-000000000002';
  const G = 'aaaaaaaa-0000-4000-8000-000000000003';
  const R = 'aaaaaaaa-0000-4000-8000-000000000004';
  const OLD = 'aaaaaaaa-0000-4000-8000-000000000005';
  const row = (playerId: string, overrides: Record<string, unknown>) => ({
    player_id: playerId,
    season_year: 2025,
    season_label: null,
    game_date: null,
    team_id: null,
    opponent_team_id: null,
    source_team_label: null,
    jersey_number: null,
    ...overrides,
  });
  const history = {
    data: [
      row(P, { season_year: 2024, season_label: 'Spring', team_id: TEAM, jersey_number: 3 }),
      row(P, { season_year: 2025, game_date: '2025-05-01', team_id: OTHER_TEAM, jersey_number: 9 }),
      row(P, { season_year: 2025, game_date: '2025-04-01', team_id: TEAM }),
      row(X, { team_id: TEAM }),
      row(G, { team_id: TEAM }),
      row(R, { team_id: TEAM }),
      row(OLD, { season_year: 2023, opponent_team_id: 'gone', source_team_label: 'Comets*' }),
    ],
  };
  const players = {
    data: [
      { id: P, first_name: 'Pat', last_name: 'Imported', jersey_number: null, is_guest_only: false },
      { id: G, first_name: 'Gus', last_name: 'Guest', jersey_number: null, is_guest_only: true },
      { id: R, first_name: 'Rosa', last_name: 'Roster', jersey_number: 8, is_guest_only: false },
      { id: OLD, first_name: 'Olga', last_name: 'Alder', jersey_number: 2, is_guest_only: false },
    ],
  };
  const results = (role: string) => ({
    'league_staff.select': staff(role),
    'historical_player_game_stats.select': history,
    'league_players.select': { data: [{ player_id: X }] },
    'player_team_memberships.select': { data: [{ player_id: R }] },
    'players.select': players,
    'teams.select': { data: [{ id: TEAM, name: 'Hawks' }, { id: OTHER_TEAM, name: 'Eagles' }] },
    'opponent_teams.select': { data: [] },
  });

  it('should list imported players not yet in the league, with their newest season’s team first', async () => {
    const { db, calls } = withRpc(results('league_admin'));
    const result = await listHistoricalLeaguePlayers(db, 'u1', { leagueId: LEAGUE });
    expect(result).toEqual({
      ok: true,
      data: [
        { playerId: OLD, firstName: 'Olga', lastName: 'Alder', jerseyNumber: 2, lastTeamName: 'Comets*', lastSeason: '2023', seasons: ['2023'] },
        { playerId: P, firstName: 'Pat', lastName: 'Imported', jerseyNumber: 9, lastTeamName: 'Eagles', lastSeason: '2025', seasons: ['2025', 'Spring 2024'] },
      ],
    });
    expect(calls.find((c) => c.table === 'historical_player_game_stats')?.filters).toMatchObject({ league_id: LEAGUE });
    // Registered in any league, this one or another, leaves a player out.
    const registeredRead = calls.find((c) => c.table === 'league_players');
    expect(registeredRead?.filters).not.toHaveProperty('league_id');
    expect(registeredRead?.filters.player_id).toEqual(expect.arrayContaining([P, X, OLD]));
    expect(calls.find((c) => c.table === 'player_team_memberships')?.filters).toMatchObject({ is_active: true });
  });

  it('should leave out a player registered in another league', async () => {
    const { db } = withRpc({
      ...results('league_admin'),
      'league_players.select': { data: [{ player_id: X }, { player_id: OLD }] },
    });
    const result = await listHistoricalLeaguePlayers(db, 'u1', { leagueId: LEAGUE });
    expect(result.ok && result.data.map((p) => p.playerId)).toEqual([P]);
  });

  it('should fall back to the source team label when the team is gone', async () => {
    const { db } = withRpc(results('league_admin'));
    const result = await listHistoricalLeaguePlayers(db, 'u1', { leagueId: LEAGUE });
    expect(result.ok && result.data.find((p) => p.playerId === OLD)?.lastTeamName).toBe('Comets*');
  });

  it('should take the last team from the latest season when two seasons share a year', async () => {
    const { db } = withRpc({
      ...results('league_admin'),
      'historical_player_game_stats.select': {
        data: [
          row(P, { season_label: 'Fall', team_id: OTHER_TEAM }),
          row(P, { season_label: 'Spring', team_id: TEAM }),
          row(P, { season_label: 'Spring', game_date: '2025-05-01', team_id: TEAM }),
        ],
      },
    });
    const result = await listHistoricalLeaguePlayers(db, 'u1', { leagueId: LEAGUE });
    const pat = result.ok ? result.data.find((p) => p.playerId === P) : undefined;
    expect(pat).toMatchObject({ lastTeamName: 'Eagles', lastSeason: 'Fall 2025', seasons: ['Fall 2025', 'Spring 2025'] });
  });

  it('should leave out a player combined into another for all seasons', async () => {
    const { db, calls } = withRpc({
      ...results('league_admin'),
      'league_player_merges.select': { data: [{ source_player_id: P, seasons: null }, { source_player_id: OLD, seasons: ['2023'] }] },
    });
    const result = await listHistoricalLeaguePlayers(db, 'u1', { leagueId: LEAGUE });
    expect(result.ok && result.data.map((p) => p.playerId)).toEqual([OLD]);
    expect(calls.find((c) => c.table === 'league_player_merges')?.filters).toMatchObject({ league_id: LEAGUE });
  });

  it('should let league managers read the history list', async () => {
    const { db } = withRpc(results('league_manager'));
    const result = await listHistoricalLeaguePlayers(db, 'u1', { leagueId: LEAGUE });
    expect(result.ok && result.data).toHaveLength(2);
  });

  it('should return an empty list when the league has no imported players', async () => {
    const { db, calls } = withRpc({ ...results('league_admin'), 'historical_player_game_stats.select': { data: [] } });
    expect(await listHistoricalLeaguePlayers(db, 'u1', { leagueId: LEAGUE })).toEqual({ ok: true, data: [] });
    expect(calls.some((c) => c.table === 'players')).toBe(false);
  });

  it('should hide the league from anyone who isn’t on its staff', async () => {
    const { db } = withRpc({ 'league_staff.select': staff(null) });
    expect(await listHistoricalLeaguePlayers(db, 'u1', { leagueId: LEAGUE })).toMatchObject({ code: 'not_found' });
  });
});

describe('registerHistoricalLeaguePlayer', () => {
  it('should register an imported player through fn_register_historical_league_player', async () => {
    const { db, rpc } = withRpc({ 'league_staff.select': staff('league_admin') }, { data: { id: PLAYER } });
    const result = await registerHistoricalLeaguePlayer(db, 'u1', { leagueId: LEAGUE, playerId: PLAYER, jerseyNumber: 12, teamId: TEAM });
    expect(result).toEqual({ ok: true, data: { playerId: PLAYER } });
    expect(rpc).toHaveBeenCalledWith('fn_register_historical_league_player', {
      p_league_id: LEAGUE,
      p_player_id: PLAYER,
      p_date_of_birth: null,
      p_jersey_number: 12,
      p_primary_position: null,
      p_team_id: TEAM,
      p_actor: 'u1',
    });
  });

  it('should refuse league managers registering', async () => {
    const { db, rpc } = withRpc({ 'league_staff.select': staff('league_manager') });
    expect(await registerHistoricalLeaguePlayer(db, 'u1', { leagueId: LEAGUE, playerId: PLAYER })).toMatchObject({ code: 'forbidden' });
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([
    ['ALREADY_IN_LEAGUE', 'conflict', 'That player is already in the league.'],
    ['ALREADY_ON_TEAM', 'conflict', 'That player is already on a team.'],
    ['NOT_IN_LEAGUE_HISTORY', 'not_found', 'That player isn’t in this league’s history.'],
    ['MERGED_INTO_PLAYER', 'conflict', 'That player was combined into another player in this league.'],
    ['REGISTERED_IN_OTHER_LEAGUE', 'conflict', 'That player is registered in another league.'],
  ])('should map %s to %s', async (message, code, error) => {
    const { db } = withRpc({ 'league_staff.select': staff('league_admin') }, { error: { message } });
    expect(await registerHistoricalLeaguePlayer(db, 'u1', { leagueId: LEAGUE, playerId: PLAYER })).toEqual({ ok: false, code, error });
  });

  it('should report a taken jersey number as a conflict', async () => {
    const { db } = withRpc({ 'league_staff.select': staff('league_admin') }, { error: { message: 'dup', code: '23505' } });
    expect(await registerHistoricalLeaguePlayer(db, 'u1', { leagueId: LEAGUE, playerId: PLAYER, teamId: TEAM, jerseyNumber: 7 })).toMatchObject({ code: 'conflict' });
  });
});

describe('updateHistoricalLeaguePlayer', () => {
  /** Routes the rpc by name: the edit and the season list the rebuild reads. */
  function withEdit(role: string | null, edit: FakeResult, extra: Parameters<typeof fakeDb>[0] = {}) {
    const fake = fakeDb({
      'league_staff.select': staff(role),
      'league_player_stat_snapshot.select': { data: [{ season: 'Spring 2025', source: 'import', scope: 'season', player_id: PLAYER }] },
      ...extra,
    });
    const rpc = jest.fn((fn: string) =>
      Promise.resolve(
        fn === 'league_snapshot_seasons'
          ? { data: [{ season: 'Spring 2025', has_live_play: false, has_import: true }], error: null }
          : { data: null, error: null, ...edit },
      ),
    );
    Object.assign(fake.db, { rpc });
    return { ...fake, rpc };
  }
  const editCalls = (rpc: jest.Mock) => rpc.mock.calls.filter(([fn]) => fn === 'fn_update_historical_league_player');

  it('should refuse league managers', async () => {
    const { db, rpc } = withEdit('league_manager', { data: false });
    expect(await updateHistoricalLeaguePlayer(db, 'u1', { leagueId: LEAGUE, playerId: PLAYER, bats: 'left' })).toMatchObject({ code: 'forbidden' });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('should send only the fields given', async () => {
    const { db, rpc } = withEdit('league_admin', { data: false });
    await updateHistoricalLeaguePlayer(db, 'u1', { leagueId: LEAGUE, playerId: PLAYER, jerseyNumber: null, bats: 'left' });
    expect(rpc).toHaveBeenCalledWith('fn_update_historical_league_player', {
      p_league_id: LEAGUE,
      p_player_id: PLAYER,
      p_changes: { jersey_number: null, bats: 'left' },
      p_actor: 'u1',
    });
  });

  it('should not call the database when nothing changes', async () => {
    const { db, rpc } = withEdit('league_admin', { data: false });
    expect(await updateHistoricalLeaguePlayer(db, 'u1', { leagueId: LEAGUE, playerId: PLAYER })).toEqual({ ok: true, data: { playerId: PLAYER, note: null } });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('should not rebuild when the name did not change', async () => {
    const { db } = withEdit('league_admin', { data: false });
    const result = await updateHistoricalLeaguePlayer(db, 'u1', { leagueId: LEAGUE, playerId: PLAYER, bats: 'left' });
    expect(result).toEqual({ ok: true, data: { playerId: PLAYER, note: null } });
    expect(recompute).not.toHaveBeenCalled();
    expect(rebuildImported).not.toHaveBeenCalled();
  });

  it('should rebuild the player’s seasons after a name change', async () => {
    const { db, rpc } = withEdit('league_admin', { data: true });
    const result = await updateHistoricalLeaguePlayer(db, 'u1', { leagueId: LEAGUE, playerId: PLAYER, firstName: 'Sam' });
    expect(result).toEqual({ ok: true, data: { playerId: PLAYER, note: null } });
    expect(editCalls(rpc)).toHaveLength(1);
    expect(rebuildImported).toHaveBeenCalledWith(db, LEAGUE, 'Spring 2025');
    expect(recompute).not.toHaveBeenCalled();
  });

  it('should save with a note when the rebuild fails', async () => {
    rebuildImported.mockRejectedValueOnce(new Error('boom'));
    const { db } = withEdit('league_admin', { data: true });
    const result = await updateHistoricalLeaguePlayer(db, 'u1', { leagueId: LEAGUE, playerId: PLAYER, lastName: 'Lee' });
    expect(result).toEqual({ ok: true, data: { playerId: PLAYER, note: 'Saved. The stats will finish updating within six hours.' } });
  });

  it('should save with a note and an ErrorLog row when reading the player’s lines fails', async () => {
    const { db } = withEdit('league_admin', { data: true }, { 'league_player_stat_snapshot.select': { error: { message: 'read failed' } } });
    const result = await updateHistoricalLeaguePlayer(db, 'u1', { leagueId: LEAGUE, playerId: PLAYER, lastName: 'Lee' });
    expect(result).toEqual({ ok: true, data: { playerId: PLAYER, note: 'Saved. The stats will finish updating within six hours.' } });
    expect(reportErrorMock).toHaveBeenCalledWith('league.player-edit', expect.any(Error), {
      userId: 'u1',
      details: { leagueId: LEAGUE, playerId: PLAYER },
    });
    expect(rebuildImported).not.toHaveBeenCalled();
  });

  it.each([
    ['REGISTERED_IN_OTHER_LEAGUE', 'conflict', 'That player is registered in another league.'],
    ['MERGED_INTO_PLAYER', 'conflict', 'That player was combined into another player in this league.'],
    ['NOT_IN_LEAGUE_HISTORY', 'not_found', 'That player isn’t in this league’s history.'],
    ['INVALID_NAME', 'invalid', 'Enter a first and last name.'],
  ])('should map the %s refusal', async (message, code, error) => {
    const { db } = withEdit('league_admin', { error: { message } });
    expect(await updateHistoricalLeaguePlayer(db, 'u1', { leagueId: LEAGUE, playerId: PLAYER, bats: 'left' })).toEqual({ ok: false, code, error });
  });
});

describe('loadHistoricalLeaguePlayer', () => {
  const row = {
    id: PLAYER,
    first_name: 'Sam',
    last_name: 'Lee',
    jersey_number: 7,
    primary_position: 'pitcher',
    bats: 'left',
    throws: 'right',
    date_of_birth: '2010-05-01',
    graduation_year: 2028,
    user_id: 'acct-1',
  };

  it('should return the details with whether the player has an account', async () => {
    const { db, rpc } = withRpc(
      {
        'league_staff.select': staff('league_admin'),
        'players.select': { data: row },
      },
      { data: true },
    );
    expect(await loadHistoricalLeaguePlayer(db, 'u1', { leagueId: LEAGUE, playerId: PLAYER })).toEqual({
      ok: true,
      data: {
        playerId: PLAYER,
        firstName: 'Sam',
        lastName: 'Lee',
        jerseyNumber: 7,
        primaryPosition: 'pitcher',
        bats: 'left',
        throws: 'right',
        dateOfBirth: '2010-05-01',
        graduationYear: 2028,
        hasAccount: true,
      },
    });
    expect(rpc).toHaveBeenCalledWith('is_league_history_player', { p_league_id: LEAGUE, p_player_id: PLAYER });
  });

  it('should be not found, reading no details, when the player isn’t a history player of the league', async () => {
    // e.g. imported here but since registered in another league or put on a roster.
    const { db, calls } = withRpc(
      {
        'league_staff.select': staff('league_admin'),
        'players.select': { data: row },
      },
      { data: false },
    );
    expect(await loadHistoricalLeaguePlayer(db, 'u1', { leagueId: LEAGUE, playerId: PLAYER })).toEqual({
      ok: false,
      code: 'not_found',
      error: 'That player isn’t in this league’s history.',
    });
    expect(calls.some((c) => c.table === 'players')).toBe(false);
  });

  it('should fail, logging the ids, when the history check fails', async () => {
    const { db, calls } = withRpc(
      {
        'league_staff.select': staff('league_admin'),
        'players.select': { data: row },
      },
      { error: { message: 'boom' } },
    );
    expect(await loadHistoricalLeaguePlayer(db, 'u1', { leagueId: LEAGUE, playerId: PLAYER })).toMatchObject({ ok: false, code: 'failed' });
    expect(calls.some((c) => c.table === 'players')).toBe(false);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining(`league=${LEAGUE} player=${PLAYER} actor=u1`), { message: 'boom' });
  });

  it('should refuse league managers', async () => {
    const { db } = withRpc({ 'league_staff.select': staff('league_manager') });
    expect(await loadHistoricalLeaguePlayer(db, 'u1', { leagueId: LEAGUE, playerId: PLAYER })).toMatchObject({ code: 'forbidden' });
  });
});
