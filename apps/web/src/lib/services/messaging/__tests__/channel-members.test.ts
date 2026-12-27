import { channelCandidatesResponseSchema, channelMembersResponseSchema } from '@baseball/shared';
import {
  addChannelMembers,
  listChannelCandidates,
  loadChannelMembers,
  removeChannelMember,
  updateChannel,
} from '../channel-members';
import { fakeDb, type FakeResult } from '../../__tests__/fake-db';

const TEAM = '11111111-1111-4111-8111-111111111111';
const CHANNEL = '22222222-2222-4222-8222-222222222222';
const PERSON = '44444444-4444-4444-8444-444444444444';

type Setup = { role?: string | null; admin?: boolean; inChannel?: boolean; type?: string; extra?: Record<string, FakeResult> };

/** A channel of the team and the actor `me` standing in it. */
function setup({ role = 'head_coach', admin = false, inChannel = true, type = 'topic', extra = {} }: Setup = {}) {
  return fakeDb({
    'channels.select': {
      data: { id: CHANNEL, team_id: TEAM, channel_type: type, name: 'Pitchers', description: null, membership: 'chosen' },
    },
    'user_profiles.select': (call) =>
      Array.isArray(call.filters.id)
        ? { data: [
            { id: 'kid', first_name: 'Alex', last_name: 'Kim' },
            { id: 'par', first_name: 'Jo', last_name: 'Abel' },
          ] }
        : { data: { is_platform_admin: admin } },
    'team_members.select': (call) =>
      call.filters.user_id === undefined
        ? { data: [
            { user_id: 'me', role: 'head_coach' }, { user_id: 'ad', role: 'athletic_director' },
            { user_id: 'asst', role: 'assistant_coach' }, { user_id: 'kid', role: 'player' },
            { user_id: 'par', role: 'parent' }, { user_id: 'ghost', role: 'parent' },
          ] }
        : { data: role ? { role } : null },
    'channel_members.select': (call) =>
      call.filters.user_id === undefined
        ? { data: [
            { user_id: 'me', user_profiles: { first_name: 'Dana', last_name: 'Reyes', is_platform_admin: false } },
            { user_id: 'ad', user_profiles: { first_name: 'Ada', last_name: 'Dean', is_platform_admin: false } },
            { user_id: 'asst', user_profiles: { first_name: 'Sam', last_name: 'Ortiz', is_platform_admin: false } },
            { user_id: 'boss', user_profiles: { first_name: 'Pat', last_name: 'Admin', is_platform_admin: true } },
          ] }
        : { data: inChannel ? { user_id: 'me' } : null },
    ...extra,
  });
}

const actions = {
  loadChannelMembers: (db: ReturnType<typeof setup>['db']) => loadChannelMembers(db, 'me', { channelId: CHANNEL }),
  addChannelMembers: (db: ReturnType<typeof setup>['db']) => addChannelMembers(db, 'me', { channelId: CHANNEL, userIds: [PERSON] }),
  removeChannelMember: (db: ReturnType<typeof setup>['db']) => removeChannelMember(db, 'me', { channelId: CHANNEL, userId: PERSON }),
  updateChannel: (db: ReturnType<typeof setup>['db']) => updateChannel(db, 'me', { channelId: CHANNEL, name: 'Arms' }),
};
const wrote = (calls: { table: string }[]) => calls.some((c) => c.table.startsWith('rpc.'));

describe.each(Object.entries(actions))('who may call %s', (_name, act) => {
  it.each(['head_coach', 'assistant_coach', 'athletic_director'])('should allow a %s in the channel', async (role) => {
    expect(await act(setup({ role }).db)).toMatchObject({ ok: true });
  });

  it('should allow a platform admin with no seat', async () => {
    expect(await act(setup({ role: null, admin: true, inChannel: false }).db)).toMatchObject({ ok: true });
  });

  it.each(['player', 'parent', 'scorekeeper', 'staff'])('should refuse a %s', async (role) => {
    const { db, calls } = setup({ role });
    expect(await act(db)).toMatchObject({ ok: false, code: 'forbidden' });
    expect(wrote(calls)).toBe(false);
  });

  it('should say nothing of the channel to a coach outside it or someone off the team', async () => {
    const outside = setup({ inChannel: false });
    expect(await act(outside.db)).toMatchObject({ ok: false, code: 'not_found' });
    expect(wrote(outside.calls)).toBe(false);
    expect(await act(setup({ role: null }).db)).toMatchObject({ ok: false, code: 'not_found' });
  });

  it('should refuse a direct channel', async () => {
    const { db, calls } = setup({ type: 'direct' });
    expect(await act(db)).toEqual({ ok: false, code: 'conflict', error: "Direct messages don't have a member list." });
    expect(wrote(calls)).toBe(false);
  });

  it('should fail, not refuse, when a permission read fails', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    expect(await act(setup({ extra: { 'team_members.select': { error: { message: 'down' } } } }).db)).toMatchObject({ ok: false, code: 'failed' });
  });
});

describe('loadChannelMembers', () => {
  it('should list members and the active team members who could be added, by last name', async () => {
    const result = await loadChannelMembers(setup().db, 'me', { channelId: CHANNEL });
    if (!result.ok) throw new Error(result.error);
    expect(channelMembersResponseSchema.parse(result.data)).toEqual(result.data);
    expect(result.data).toMatchObject({ teamId: TEAM, name: 'Pitchers', membership: 'chosen' });
    expect(result.data.members.map((m) => [m.lastName, m.role, m.isPlatformAdmin, m.canRemove])).toEqual([
      ['Admin', null, true, false],
      ['Dean', 'athletic_director', false, false],
      ['Ortiz', 'assistant_coach', false, true],
      ['Reyes', 'head_coach', false, false],
    ]);
    // 'ghost' has no profile to name them by.
    expect(result.data.candidates.map((c) => c.lastName)).toEqual(['Abel', 'Kim']);
  });
});

describe('writes', () => {
  it('should add, remove and rename through the database functions', async () => {
    const add = setup();
    expect(await actions.addChannelMembers(add.db)).toEqual({ ok: true, data: { channelId: CHANNEL } });
    expect(add.calls.at(-1)).toMatchObject({ table: 'rpc.add_channel_members', payload: { p_channel_id: CHANNEL, p_user_ids: [PERSON], p_actor: 'me' } });

    const remove = setup();
    await actions.removeChannelMember(remove.db);
    expect(remove.calls.at(-1)).toMatchObject({
      table: 'rpc.remove_channel_member', payload: { p_channel_id: CHANNEL, p_user_id: PERSON, p_actor: 'me' },
    });
  });

  it('should send only the fields that change', async () => {
    const { db, calls } = setup();
    await updateChannel(db, 'me', { channelId: CHANNEL, description: 'x' });
    expect(calls.at(-1)?.payload).toEqual({ p_channel_id: CHANNEL, p_changes: { description: 'x' }, p_actor: 'me' });

    const cleared = setup();
    await updateChannel(cleared.db, 'me', { channelId: CHANNEL, description: ' ', membership: 'everyone' });
    expect(cleared.calls.at(-1)?.payload).toEqual({ p_channel_id: CHANNEL, p_changes: { description: null, membership: 'everyone' }, p_actor: 'me' });

    expect(await updateChannel(setup().db, 'me', { channelId: CHANNEL })).toMatchObject({ ok: false, code: 'invalid' });
  });

  it.each([
    [{ code: 'P0001', hint: 'member_not_on_team' }, 'conflict', 'Only active members of the team can be added.'],
    [{ code: 'P0001', hint: 'member_always_included' }, 'conflict', 'Head coaches and athletic directors are always included.'],
    [{ code: 'P0001', hint: 'channel_not_manageable' }, 'forbidden', 'Only coaches in this channel can change it.'],
    [{ code: 'P0001', hint: 'channel_not_found' }, 'not_found', 'Channel not found.'],
    [{ code: '40P01' }, 'conflict', 'Someone else changed this at the same time. Try again.'],
  ])('should explain a refusal %j', async (error, code, message) => {
    const { db } = setup({ extra: { 'rpc.add_channel_members': { error } } });
    expect(await actions.addChannelMembers(db)).toEqual({ ok: false, code, error: message });
  });
});

describe('listChannelCandidates', () => {
  it("should give a coach the team's active members, and refuse anyone else", async () => {
    const result = await listChannelCandidates(setup().db, 'me', { teamId: TEAM });
    if (!result.ok) throw new Error(result.error);
    expect(channelCandidatesResponseSchema.parse(result.data)).toEqual(result.data);
    expect(result.data.people.map((p) => p.userId)).toEqual(['par', 'kid']);
    expect(await listChannelCandidates(setup({ role: 'parent' }).db, 'me', { teamId: TEAM })).toMatchObject({ ok: false, code: 'forbidden' });
    expect(await listChannelCandidates(setup({ role: null }).db, 'me', { teamId: TEAM })).toMatchObject({ ok: false, code: 'not_found' });
  });
});
