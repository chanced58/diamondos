import type { User } from '@supabase/supabase-js';
import { acceptInvitation } from '../process-invite';
import { fakeDb, type FakeCall } from '../../services/__tests__/fake-db';

const mockAddToTeamChannels = jest.fn();
jest.mock('@/lib/team-channels', () => ({
  addToTeamChannels: (...args: unknown[]) => mockAddToTeamChannels(...args),
}));

const TEAM = '11111111-1111-4111-8111-111111111111';
const CHILD = '22222222-2222-4222-8222-222222222222';
const OTHER_TEAM_PLAYER = '33333333-3333-4333-8333-333333333333';
const user = { id: 'u1', email: 'New.Coach@Example.com' } as User;
const writes = (calls: FakeCall[], table: string) => calls.filter((c) => c.table === table && c.op !== 'select');
const pendingInvite = (role: string) => ({ 'team_invitations.select': { data: { id: 'inv1', role, first_name: 'Ana', last_name: 'Ruiz' } } });
/**
 * A pending player invitation (sent 2026-12-01) recording CHILD; `player` is the
 * recorded player's row, `others` the team's other pending player invitations.
 */
const recordedInvite = ({ player, others = [] }: { player: Record<string, unknown> | null; others?: unknown[] }) => ({
  'team_invitations.select': (call: FakeCall) =>
    'email' in call.filters
      ? { data: { id: 'inv1', role: 'player', first_name: null, last_name: null, player_ids: [CHILD], invited_at: '2026-12-01T00:00:00Z' } }
      : { data: others },
  'players.select': { data: player },
});
const accept = (db: ReturnType<typeof fakeDb>['db'], extra: { playerId?: string | null; playersParam?: string | null } = {}) =>
  acceptInvitation(db, user, { teamId: TEAM, playerId: extra.playerId ?? null, playersParam: extra.playersParam ?? null });

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});

describe('acceptInvitation', () => {
  it('should grant nothing without a pending invitation for the user’s email on the team', async () => {
    const { db, calls } = fakeDb({});
    await accept(db);

    expect(calls[0]).toMatchObject({ table: 'team_invitations', filters: { team_id: TEAM, email: 'new.coach@example.com', status: 'pending' } });
    expect(calls.filter((c) => c.op !== 'select')).toHaveLength(0);
    expect(mockAddToTeamChannels).not.toHaveBeenCalled();
  });

  it('should join with the invitation’s role, whatever the link said, and mark it accepted', async () => {
    const { db, calls } = fakeDb(pendingInvite('assistant_coach'));
    await accept(db);

    expect(writes(calls, 'team_members')[0].payload).toEqual({ team_id: TEAM, user_id: 'u1', role: 'assistant_coach', is_active: true });
    expect(mockAddToTeamChannels).toHaveBeenCalledWith(db, TEAM, 'u1', 'assistant_coach');
    expect(writes(calls, 'team_invitations')[0]).toMatchObject({ payload: { status: 'accepted' }, filters: { id: 'inv1' } });
    expect(writes(calls, 'user_profiles')[0].payload).toEqual({ email: 'New.Coach@Example.com', first_name: 'Ana', last_name: 'Ruiz' });
  });

  it('should claim the named player only when they are unclaimed with the user’s email on the team', async () => {
    const { db, calls } = fakeDb({ ...pendingInvite('player'), 'players.select': { data: [{ id: CHILD }, { id: OTHER_TEAM_PLAYER }] } });
    await accept(db, { playerId: CHILD });

    expect(calls.find((c) => c.table === 'players')?.filters).toEqual({ team_id: TEAM, email: 'new.coach@example.com', 'user_id is': null });
    const claim = writes(calls, 'players')[0];
    expect(claim.payload).toEqual({ user_id: 'u1' });
    expect(claim.filters).toEqual({ id: CHILD, team_id: TEAM, 'user_id is': null });
  });

  it('should claim the player a player invitation records, whatever their roster email and the link', async () => {
    const { db, calls } = fakeDb(recordedInvite({ player: { id: CHILD, user_id: null, email: 'someone.else@example.com' } }));
    await accept(db, { playerId: OTHER_TEAM_PLAYER });

    expect(calls.some((c) => c.table === 'players' && c.op === 'select' && 'email' in c.filters)).toBe(false);
    expect(writes(calls, 'players')[0]).toMatchObject({ payload: { user_id: 'u1' }, filters: { id: CHILD, team_id: TEAM, 'user_id is': null } });
    expect(writes(calls, 'team_invitations')[0].payload).toMatchObject({ status: 'accepted' });
  });

  it('should look up the recorded player on the invited team only', async () => {
    const { db, calls } = fakeDb(recordedInvite({ player: { id: CHILD, user_id: null } }));
    await accept(db);
    expect(calls.find((c) => c.table === 'players' && c.op === 'select')?.filters).toEqual({ id: CHILD, team_id: TEAM });
    expect(calls.find((c) => c.table === 'team_invitations' && c.op === 'select' && !('email' in c.filters))?.filters).toEqual({
      team_id: TEAM,
      role: 'player',
      status: 'pending',
      'id!=': 'inv1',
    });
  });

  it('should join and claim nothing, and cancel the invitation, when another account already holds the recorded player', async () => {
    const { db, calls } = fakeDb(recordedInvite({ player: { id: CHILD, user_id: 'someone-else' } }));
    await accept(db);

    expect(writes(calls, 'team_members')).toHaveLength(0);
    expect(writes(calls, 'players')).toHaveLength(0);
    expect(mockAddToTeamChannels).not.toHaveBeenCalled();
    expect(writes(calls, 'team_invitations')).toEqual([
      expect.objectContaining({ op: 'update', payload: { status: 'cancelled' }, filters: { id: 'inv1', status: 'pending' } }),
    ]);
  });

  it('should finish an acceptance whose claim already went through for this user', async () => {
    const { db, calls } = fakeDb(recordedInvite({ player: { id: CHILD, user_id: 'u1' } }));
    await accept(db);
    expect(writes(calls, 'team_members')).toHaveLength(1);
    expect(writes(calls, 'team_invitations')[0].payload).toMatchObject({ status: 'accepted' });
  });

  it('should claim nothing through an invitation a later one for the same player replaced', async () => {
    const { db, calls } = fakeDb(
      recordedInvite({
        player: { id: CHILD, user_id: null },
        others: [
          { id: 'inv0', player_ids: [CHILD], invited_at: '2026-11-01T00:00:00Z' },
          { id: 'inv2', player_ids: [CHILD], invited_at: '2026-12-05T00:00:00Z' },
        ],
      }),
    );
    await accept(db);

    expect(writes(calls, 'team_members')).toHaveLength(0);
    expect(writes(calls, 'players')).toHaveLength(0);
    expect(writes(calls, 'team_invitations')[0]).toMatchObject({ payload: { status: 'cancelled' }, filters: { id: 'inv1' } });
  });

  it('should still claim when only earlier or other players’ invitations are pending', async () => {
    const { db, calls } = fakeDb(
      recordedInvite({
        player: { id: CHILD, user_id: null },
        others: [
          { id: 'inv0', player_ids: [CHILD], invited_at: '2026-11-01T00:00:00Z' },
          { id: 'inv2', player_ids: [OTHER_TEAM_PLAYER], invited_at: '2026-12-05T00:00:00Z' },
        ],
      }),
    );
    await accept(db);
    expect(writes(calls, 'players')[0]).toMatchObject({ payload: { user_id: 'u1' }, filters: { id: CHILD } });
    expect(writes(calls, 'team_invitations')[0].payload).toMatchObject({ status: 'accepted' });
  });

  it('should leave the invitation pending, granting nothing, when the recorded player cannot be read', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const { db, calls } = fakeDb({ ...recordedInvite({ player: null }), 'players.select': { error: { message: 'boom' } } });
    await accept(db);
    expect(calls.filter((c) => c.op !== 'select')).toHaveLength(0);
  });

  it('should claim the only matching player when the link names none, and nothing when several match', async () => {
    const one = fakeDb({ ...pendingInvite('player'), 'players.select': { data: [{ id: CHILD }] } });
    await accept(one.db);
    expect(writes(one.calls, 'players')[0].filters).toMatchObject({ id: CHILD });

    const siblings = fakeDb({ ...pendingInvite('player'), 'players.select': { data: [{ id: CHILD }, { id: OTHER_TEAM_PLAYER }] } });
    await accept(siblings.db);
    expect(writes(siblings.calls, 'players')).toHaveLength(0);
  });

  it('should claim nothing for a malformed or unmatched player id', async () => {
    const malformed = fakeDb({ ...pendingInvite('player'), 'players.select': { data: [{ id: CHILD }] } });
    await accept(malformed.db, { playerId: 'not-a-uuid' });
    expect(malformed.calls.some((c) => c.table === 'players')).toBe(false);

    const unmatched = fakeDb({ ...pendingInvite('player'), 'players.select': { data: [{ id: CHILD }] } });
    await accept(unmatched.db, { playerId: OTHER_TEAM_PLAYER });
    expect(writes(unmatched.calls, 'players')).toHaveLength(0);
  });

  it('should link a parent to the children the invitation records, whatever the link lists', async () => {
    const { db, calls } = fakeDb({
      'team_invitations.select': { data: { id: 'inv1', role: 'parent', first_name: null, last_name: null, player_ids: [CHILD] } },
      'players.select': { data: [{ id: CHILD }] },
    });
    await accept(db, { playersParam: `${CHILD},${OTHER_TEAM_PLAYER}` });

    expect(calls.find((c) => c.table === 'players')?.filters).toEqual({ team_id: TEAM, is_active: true, id: [CHILD] });
    expect(writes(calls, 'parent_player_links')[0].payload).toEqual([{ parent_user_id: 'u1', player_id: CHILD }]);
  });

  it('should link no children when the invitation records none', async () => {
    const { db, calls } = fakeDb({
      'team_invitations.select': { data: { id: 'inv1', role: 'parent', first_name: null, last_name: null, player_ids: [] } },
    });
    await accept(db, { playersParam: CHILD });
    expect(calls.some((c) => c.table === 'players' || c.table === 'parent_player_links')).toBe(false);
  });

  it('should hold an older invitation’s link list to active players on the invited team', async () => {
    const { db, calls } = fakeDb({ ...pendingInvite('parent'), 'players.select': { data: [{ id: CHILD }] } });
    await accept(db, { playersParam: `${CHILD},${OTHER_TEAM_PLAYER},not-a-uuid` });

    const lookup = calls.find((c) => c.table === 'players');
    expect(lookup?.filters).toEqual({ team_id: TEAM, is_active: true, id: [CHILD, OTHER_TEAM_PLAYER] });
    expect(writes(calls, 'parent_player_links')[0].payload).toEqual([{ parent_user_id: 'u1', player_id: CHILD }]);
  });

  it('should leave the invitation pending when linking fails, so the next sign-in retries', async () => {
    const { db, calls } = fakeDb({
      'team_invitations.select': { data: { id: 'inv1', role: 'parent', first_name: null, last_name: null, player_ids: [CHILD] } },
      'players.select': { data: [{ id: CHILD }] },
      'parent_player_links.upsert': { error: { message: 'boom' } },
    });
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    await accept(db);
    expect(writes(calls, 'team_invitations')).toHaveLength(0);
  });

  it('should mark the invitation accepted after the claim', async () => {
    const { db, calls } = fakeDb({ ...pendingInvite('player'), 'players.select': { data: [{ id: CHILD }] } });
    await accept(db);
    const order = calls.filter((c) => c.op !== 'select').map((c) => c.table);
    expect(order.indexOf('players')).toBeLessThan(order.indexOf('team_invitations'));
  });

  it('should not claim players or link children for a coach invitation', async () => {
    const { db, calls } = fakeDb(pendingInvite('head_coach'));
    await accept(db, { playerId: CHILD, playersParam: CHILD });
    expect(calls.some((c) => c.table === 'players')).toBe(false);
    expect(calls.some((c) => c.table === 'parent_player_links')).toBe(false);
  });
});
