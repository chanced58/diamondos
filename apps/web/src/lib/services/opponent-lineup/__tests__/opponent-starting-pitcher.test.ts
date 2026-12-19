import { fakeDb } from '@/lib/services/__tests__/fake-db';
import { addOpponentStartingPitcher } from '../opponent-starting-pitcher';

const authorizeGameStart = jest.fn();
jest.mock('../../games/authorize', () => ({
  authorizeGameStart: (...args: unknown[]) => authorizeGameStart(...args),
}));

const GAME_ID = '11111111-1111-4111-8111-111111111111';

function game(over: Record<string, unknown> = {}) {
  return {
    team_id: 'team-1',
    opponent_name: 'Tigers',
    opponent_team_id: 'opp-team',
    status: 'scheduled',
    league_game_id: null,
    ...over,
  };
}

const writes = (calls: { op: string }[]) => calls.filter((c) => c.op !== 'select');

beforeEach(() => {
  authorizeGameStart.mockReset();
  authorizeGameStart.mockResolvedValue({ ok: true, data: game() });
});

describe('addOpponentStartingPitcher', () => {
  it('should refuse someone who may not start the game', async () => {
    authorizeGameStart.mockResolvedValue({ ok: false, code: 'forbidden', error: 'Only coaches and scorekeepers can perform this action.' });
    const { db, calls } = fakeDb();
    const result = await addOpponentStartingPitcher(db, 'scorer', { gameId: GAME_ID, jerseyNumber: '12' });
    expect(result).toMatchObject({ ok: false, code: 'forbidden' });
    expect(writes(calls)).toHaveLength(0);
  });

  it("should add a scorekeeper's pitcher to the game's opponent team", async () => {
    const { db, calls } = fakeDb({
      'opponent_teams.select': { data: { league_id: null, linked_team_id: null } },
      'opponent_players.select': { data: [] },
      'opponent_players.insert': { data: { id: 'new-p' } },
    });
    const result = await addOpponentStartingPitcher(db, 'scorer', {
      gameId: GAME_ID,
      firstName: ' Sam ',
      lastName: 'Lee',
      jerseyNumber: '12',
    });
    expect(result).toEqual({ ok: true, data: { opponentTeamId: 'opp-team', opponentPlayerId: 'new-p' } });
    expect(calls.find((c) => c.table === 'opponent_players' && c.op === 'insert')?.payload).toMatchObject({
      opponent_team_id: 'opp-team',
      first_name: 'Sam',
      jersey_number: '12',
    });
  });

  it('should create and link their team when the game has none', async () => {
    authorizeGameStart.mockResolvedValue({ ok: true, data: game({ opponent_team_id: null }) });
    const { db, calls } = fakeDb({
      'opponent_teams.insert': { data: { id: 'created-team' } },
      'games.update': { data: [{ id: GAME_ID }] },
      'opponent_teams.select': { data: { league_id: null, linked_team_id: null } },
      'opponent_players.select': { data: [] },
      'opponent_players.insert': { data: { id: 'new-p' } },
    });
    const result = await addOpponentStartingPitcher(db, 'scorer', { gameId: GAME_ID, jerseyNumber: '12' });
    expect(result).toEqual({ ok: true, data: { opponentTeamId: 'created-team', opponentPlayerId: 'new-p' } });
    expect(calls.find((c) => c.table === 'opponent_teams' && c.op === 'insert')?.payload).toEqual({
      team_id: 'team-1',
      name: 'Tigers',
      created_by: 'scorer',
    });
    const link = calls.find((c) => c.table === 'games' && c.op === 'update');
    expect(link?.filters).toMatchObject({ id: GAME_ID, 'opponent_team_id is': null });
  });

  it('should take the team another scorer linked first and drop its own', async () => {
    authorizeGameStart.mockResolvedValue({ ok: true, data: game({ opponent_team_id: null }) });
    const { db, calls } = fakeDb({
      'opponent_teams.insert': { data: { id: 'created-team' } },
      'games.update': { data: [] },
      'games.select': { data: { opponent_team_id: 'winner-team' } },
      'opponent_teams.select': { data: { league_id: null, linked_team_id: null } },
      'opponent_players.select': { data: [] },
      'opponent_players.insert': { data: { id: 'new-p' } },
    });
    const result = await addOpponentStartingPitcher(db, 'scorer', { gameId: GAME_ID, jerseyNumber: '12' });
    expect(result).toEqual({ ok: true, data: { opponentTeamId: 'winner-team', opponentPlayerId: 'new-p' } });
    expect(calls.find((c) => c.table === 'opponent_teams' && c.op === 'delete')?.filters).toEqual({ id: 'created-team' });
  });

  it('should refuse a blank pitcher on a regular game', async () => {
    const { db, calls } = fakeDb();
    const result = await addOpponentStartingPitcher(db, 'scorer', { gameId: GAME_ID });
    expect(result).toMatchObject({ ok: false, code: 'invalid' });
    expect(writes(calls)).toHaveLength(0);
  });

  it('should add a blank pitcher on a league game as an unknown player of it', async () => {
    authorizeGameStart.mockResolvedValue({ ok: true, data: game({ league_game_id: 'lg-1' }) });
    const { db, calls } = fakeDb({ 'opponent_players.insert': { data: { id: 'unknown-p' } } });
    const result = await addOpponentStartingPitcher(db, 'staff', { gameId: GAME_ID });
    expect(result).toEqual({ ok: true, data: { opponentTeamId: 'opp-team', opponentPlayerId: 'unknown-p' } });
    expect(calls.find((c) => c.table === 'opponent_players' && c.op === 'insert')?.payload).toMatchObject({
      placeholder_game_id: 'lg-1',
    });
  });

  it('should not create a team for a league game', async () => {
    authorizeGameStart.mockResolvedValue({ ok: true, data: game({ league_game_id: 'lg-1', opponent_team_id: null }) });
    const { db, calls } = fakeDb();
    const result = await addOpponentStartingPitcher(db, 'staff', { gameId: GAME_ID, jerseyNumber: '3' });
    expect(result).toMatchObject({ ok: false, code: 'conflict' });
    expect(writes(calls)).toHaveLength(0);
  });

  it('should refuse a finished game', async () => {
    authorizeGameStart.mockResolvedValue({ ok: true, data: game({ status: 'completed' }) });
    const { db } = fakeDb();
    const result = await addOpponentStartingPitcher(db, 'scorer', { gameId: GAME_ID, jerseyNumber: '3' });
    expect(result).toMatchObject({ ok: false, code: 'conflict' });
  });
});
