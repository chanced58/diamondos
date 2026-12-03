import { addRosterPlayers } from '../add-roster-players';
import { fakeDb } from '../../__tests__/fake-db';

const mockGetRosterAccess = jest.fn();
jest.mock('@/lib/roster-access', () => ({
  getRosterAccess: (...args: unknown[]) => mockGetRosterAccess(...args),
}));

const TEAM = '11111111-1111-4111-8111-111111111111';
const P1 = '22222222-2222-4222-8222-222222222221';
const P2 = '22222222-2222-4222-8222-222222222222';
const ACTOR = '33333333-3333-4333-8333-333333333333';
const MANAGER = { canView: true, canManage: true, role: 'head_coach' };
const PARENT = { canView: true, canManage: false, role: 'parent' };
const STRANGER = { canView: false, canManage: false, role: null };

const players = [
  { id: P1, firstName: 'Sam', lastName: 'Lee', jerseyNumber: 7, primaryPosition: 'shortstop', bats: 'right', throws: 'left', graduationYear: 2027 },
  { id: P2, firstName: 'Al', lastName: 'Ray', jerseyNumber: null, primaryPosition: null, bats: null, throws: null, graduationYear: null },
];
const input = { teamId: TEAM, players };

function setup(rpcResult: { data?: unknown; error?: unknown } = { data: 2, error: null }) {
  const { db } = fakeDb();
  const rpc = jest.fn().mockResolvedValue({ data: null, error: null, ...rpcResult });
  (db as unknown as { rpc: unknown }).rpc = rpc;
  return { db, rpc };
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  mockGetRosterAccess.mockResolvedValue(MANAGER);
});

describe('addRosterPlayers', () => {
  it('should save every row through the database function for a roster manager', async () => {
    const { db, rpc } = setup();
    const result = await addRosterPlayers(db, ACTOR, input);
    expect(result).toEqual({ ok: true, data: { added: 2 } });
    expect(rpc).toHaveBeenCalledWith('add_roster_players', {
      p_team_id: TEAM,
      p_actor: ACTOR,
      p_players: [
        { id: P1, first_name: 'Sam', last_name: 'Lee', jersey_number: 7, primary_position: 'shortstop', bats: 'right', throws: 'left', graduation_year: 2027 },
        { id: P2, first_name: 'Al', last_name: 'Ray', jersey_number: null, primary_position: null, bats: null, throws: null, graduation_year: null },
      ],
    });
  });

  it('should refuse invalid input before anything else', async () => {
    const { db, rpc } = setup();
    const result = await addRosterPlayers(db, ACTOR, { teamId: TEAM, players: [] });
    expect(result).toMatchObject({ ok: false, code: 'invalid' });
    expect(mockGetRosterAccess).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it('should refuse a parent on the team as forbidden', async () => {
    mockGetRosterAccess.mockResolvedValue(PARENT);
    const { db, rpc } = setup();
    expect(await addRosterPlayers(db, ACTOR, input)).toEqual({ ok: false, code: 'forbidden', error: 'Only coaches can manage the roster.' });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('should answer not_found for a stranger', async () => {
    mockGetRosterAccess.mockResolvedValue(STRANGER);
    const { db, rpc } = setup();
    expect(await addRosterPlayers(db, ACTOR, input)).toEqual({ ok: false, code: 'not_found', error: 'Team not found.' });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('should name the player and jersey when a jersey is taken', async () => {
    const { db } = setup({ error: { code: '23505', hint: 'jersey_taken', details: P1, message: 'x' } });
    expect(await addRosterPlayers(db, ACTOR, input)).toEqual({
      ok: false,
      code: 'conflict',
      error: 'Jersey #7 is already taken on this team.',
      playerId: P1,
    });
  });

  it('should still refuse a taken jersey whose player is not in the input', async () => {
    const { db } = setup({ error: { code: '23505', hint: 'jersey_taken', details: 'nope', message: 'x' } });
    expect(await addRosterPlayers(db, ACTOR, input)).toMatchObject({ ok: false, code: 'conflict', error: 'That jersey number is already taken on this team.' });
  });

  it('should map team_not_found to not_found', async () => {
    const { db } = setup({ error: { code: 'P0002', hint: 'team_not_found', message: 'x' } });
    expect(await addRosterPlayers(db, ACTOR, input)).toEqual({ ok: false, code: 'not_found', error: 'Team not found.' });
  });

  it('should map save_id_conflict to conflict', async () => {
    const { db } = setup({ error: { code: 'P0001', hint: 'save_id_conflict', message: 'x' } });
    expect(await addRosterPlayers(db, ACTOR, input)).toEqual({
      ok: false,
      code: 'conflict',
      error: 'Some of these players were already saved. Reload and check the roster.',
    });
  });

  it.each(['40001', '40P01'])('should answer a concurrent write (%s) as conflict', async (code) => {
    const { db } = setup({ error: { code, message: 'x' } });
    expect(await addRosterPlayers(db, ACTOR, input)).toEqual({
      ok: false,
      code: 'conflict',
      error: 'Someone else changed this at the same time. Try again.',
    });
  });

  it('should log team and actor and hide any other error', async () => {
    const { db } = setup({ error: { code: 'XX000', message: 'boom' } });
    const result = await addRosterPlayers(db, ACTOR, input);
    expect(result).toEqual({ ok: false, code: 'failed', error: 'Something went wrong. Please try again.' });
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining(`team=${TEAM}`), expect.anything());
    expect((console.error as jest.Mock).mock.calls[0][0]).toContain(`actor=${ACTOR}`);
  });
});
