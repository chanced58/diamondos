import { SubscriptionTier, channelDetailResponseSchema, dmCandidatesResponseSchema, DEFAULT_TIER_FEATURES } from '@baseball/shared';
import {
  createTeamChannel,
  deleteChannel,
  deleteMessage,
  listDmCandidates,
  loadChannel,
  startDirectMessage,
} from '../team-messaging';
import { fakeDb } from '../../__tests__/fake-db';

const mockLoadTeamFeatures = jest.fn();
jest.mock('@/lib/features/effective-features', () => ({
  loadTeamFeatures: (...args: unknown[]) => mockLoadTeamFeatures(...args),
}));

const TEAM = '11111111-1111-4111-8111-111111111111';
const CHANNEL = '22222222-2222-4222-8222-222222222222';
const MESSAGE = '33333333-3333-4333-8333-333333333333';
const OTHER = '44444444-4444-4444-8444-444444444444';

const role = (r: string) => ({ data: { role: r } });

beforeEach(() => {
  jest.clearAllMocks();
  mockLoadTeamFeatures.mockResolvedValue(DEFAULT_TIER_FEATURES[SubscriptionTier.ALL_STAR as SubscriptionTier]);
});

describe('loadChannel', () => {
  const topic = {
    'channel_members.select': { data: { can_post: true } },
    'channels.select': { data: { id: CHANNEL, team_id: TEAM, channel_type: 'topic', name: 'Carpool', description: null, channel_members: [] } },
  };

  it('should close the channel to someone no longer on the team, and mark nothing read', async () => {
    const { db, calls } = fakeDb({ ...topic, 'team_members.select': [{ data: null }, { data: [{ user_id: OTHER, role: 'head_coach' }] }] });
    expect(await loadChannel(db, 'me', { channelId: CHANNEL })).toMatchObject({ ok: false, code: 'not_found' });
    expect(calls.some((c) => c.op === 'update')).toBe(false);
  });

  it('should fail, not close the channel, when the seats cannot be read', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const { db } = fakeDb({ ...topic, 'team_members.select': { error: { message: 'down' } } });
    expect(await loadChannel(db, 'me', { channelId: CHANNEL })).toMatchObject({ ok: false, code: 'failed' });
  });

  it('should fail, not close the channel, when the profile cannot be read', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const { db } = fakeDb({
      ...topic,
      'user_profiles.select': { error: { message: 'down' } },
      'team_members.select': [{ data: null }, { data: [] }],
    });
    expect(await loadChannel(db, 'me', { channelId: CHANNEL })).toMatchObject({ ok: false, code: 'failed' });
  });

  it('should open a channel to a platform admin with no seat, who manages its members', async () => {
    const { db } = fakeDb({
      ...topic,
      'user_profiles.select': { data: { is_platform_admin: true } },
      'team_members.select': [{ data: null }, { data: [] }],
    });
    expect(await loadChannel(db, 'me', { channelId: CHANNEL })).toMatchObject({ ok: true, data: { canManageMembers: true } });
  });

  it("should give a member the channel, a DM named for the other person, and mark it read", async () => {
    const { db, calls } = fakeDb({
      'channel_members.select': { data: { can_post: true } },
      'channels.select': {
        data: {
          id: CHANNEL, team_id: TEAM, channel_type: 'direct', name: null, description: null,
          channel_members: [
            { user_id: 'me', user_profiles: { first_name: 'Me', last_name: 'Self' } },
            { user_id: OTHER, user_profiles: { first_name: 'Ann', last_name: 'Coit' } },
          ],
        },
      },
      'team_members.select': [role('parent'), { data: [{ user_id: 'me', role: 'parent' }, { user_id: OTHER, role: 'head_coach' }] }],
    });
    const result = await loadChannel(db, 'me', { channelId: CHANNEL });
    if (!result.ok) throw new Error(result.error);

    expect(channelDetailResponseSchema.parse(result.data)).toEqual(result.data);
    expect(result.data).toMatchObject({
      channel: { displayName: 'Ann Coit', channelType: 'direct' },
      canPost: true,
      isCoach: false,
      canDeleteChannel: false,
      canManageMembers: false,
      memberRoles: { me: 'parent', [OTHER]: 'head_coach' },
    });
    const read = calls.find((c) => c.table === 'channel_members' && c.op === 'update')!;
    expect(read.filters).toEqual({ channel_id: CHANNEL, user_id: 'me' });
    expect(read.payload).toHaveProperty('last_read_at');
  });

  it('should leave the channel unread for an app that marks what it shows', async () => {
    const { db, calls } = fakeDb({
      'channel_members.select': { data: { can_post: true } },
      'channels.select': { data: { id: CHANNEL, team_id: TEAM, channel_type: 'topic', name: 'Carpool', description: null, channel_members: [] } },
      'team_members.select': [role('player'), { data: [{ user_id: 'me', role: 'player' }] }],
    });
    expect(await loadChannel(db, 'me', { channelId: CHANNEL, markRead: false })).toMatchObject({ ok: true });
    expect(calls.some((c) => c.op === 'update')).toBe(false);
  });

  it('should hide an announcement channel when the team’s plan lacks announcements', async () => {
    const announcement = {
      'channel_members.select': { data: { can_post: true } },
      'channels.select': { data: { id: CHANNEL, team_id: TEAM, channel_type: 'announcement', name: 'Announcements', description: null, channel_members: [] } },
      'team_members.select': [role('head_coach'), { data: [{ user_id: 'me', role: 'head_coach' }] }],
    };
    mockLoadTeamFeatures.mockResolvedValue(DEFAULT_TIER_FEATURES[SubscriptionTier.FREE as SubscriptionTier]);
    const free = fakeDb(announcement);
    expect(await loadChannel(free.db, 'coach-1', { channelId: CHANNEL })).toMatchObject({ ok: false, code: 'not_found' });
    expect(free.calls.some((c) => c.op === 'update')).toBe(false);
    expect(mockLoadTeamFeatures).toHaveBeenCalledWith(free.db, TEAM);

    mockLoadTeamFeatures.mockResolvedValue(DEFAULT_TIER_FEATURES[SubscriptionTier.PRO as SubscriptionTier]);
    expect(await loadChannel(fakeDb(announcement).db, 'coach-1', { channelId: CHANNEL })).toMatchObject({ ok: true });
  });

  it('should hide a channel from someone who is not in it', async () => {
    const { db } = fakeDb({ 'channel_members.select': { data: null } });
    expect(await loadChannel(db, 'stranger', { channelId: CHANNEL })).toMatchObject({ ok: false, code: 'not_found' });
  });
});

describe('deleteMessage', () => {
  const message = (senderId: string) => ({
    'messages.select': { data: { sender_id: senderId, channel_id: CHANNEL, channels: { team_id: TEAM } } },
  });

  it('should let the sender soft-delete their own message', async () => {
    const { db, calls } = fakeDb(message('me'));
    expect(await deleteMessage(db, 'me', { messageId: MESSAGE })).toEqual({ ok: true, data: { messageId: MESSAGE } });
    const update = calls.find((c) => c.op === 'update')!;
    expect(update.filters).toEqual({ id: MESSAGE });
    expect(update.payload).toMatchObject({ body: '' });
    expect(calls.find((c) => c.table === 'messages' && c.op === 'select')?.filters).toMatchObject({ 'deleted_at is': null });
  });

  it("should let a coach delete anyone's message, and no one else", async () => {
    const channel = { 'channels.select': { data: { id: CHANNEL, team_id: TEAM, channel_type: 'topic' } } };
    const coach = fakeDb({
      ...message(OTHER), ...channel, 'team_members.select': role('assistant_coach'), 'channel_members.select': { data: { user_id: 'coach-1' } },
    });
    expect(await deleteMessage(coach.db, 'coach-1', { messageId: MESSAGE })).toMatchObject({ ok: true });

    const outside = fakeDb({ ...message(OTHER), ...channel, 'team_members.select': role('assistant_coach') });
    expect(await deleteMessage(outside.db, 'coach-2', { messageId: MESSAGE })).toMatchObject({ ok: false, code: 'forbidden' });
    expect(outside.calls.some((c) => c.op === 'update')).toBe(false);

    const parent = fakeDb({ ...message(OTHER), ...channel, 'team_members.select': role('parent'), 'channel_members.select': { data: { user_id: 'parent-1' } } });
    expect(await deleteMessage(parent.db, 'parent-1', { messageId: MESSAGE })).toMatchObject({ ok: false, code: 'forbidden' });
    expect(parent.calls.some((c) => c.op === 'update')).toBe(false);
  });
});

describe('deleteChannel', () => {
  const inChannel = { 'channel_members.select': { data: { user_id: 'coach-1' } } };
  const channel = (type: string) => ({ 'channels.select': { data: { id: CHANNEL, team_id: TEAM, channel_type: type } } });

  it('should let a coach delete a topic channel but never a DM', async () => {
    const topic = fakeDb({ ...inChannel, ...channel('topic'), 'team_members.select': role('head_coach') });
    expect(await deleteChannel(topic.db, 'coach-1', { channelId: CHANNEL })).toEqual({ ok: true, data: { channelId: CHANNEL } });
    expect(topic.calls.at(-1)).toMatchObject({ table: 'rpc.delete_team_channel', payload: { p_channel_id: CHANNEL, p_actor: 'coach-1' } });

    const dm = fakeDb({ ...inChannel, ...channel('direct'), 'team_members.select': role('head_coach') });
    expect(await deleteChannel(dm.db, 'coach-1', { channelId: CHANNEL })).toMatchObject({ ok: false, code: 'conflict' });
  });

  it('should refuse a coach who lost the channel after the first check', async () => {
    const { db } = fakeDb({
      ...inChannel, ...channel('topic'), 'team_members.select': role('head_coach'),
      'rpc.delete_team_channel': { error: { code: 'P0001', hint: 'channel_not_manageable' } },
    });
    expect(await deleteChannel(db, 'coach-1', { channelId: CHANNEL })).toMatchObject({ ok: false, code: 'forbidden' });
  });

  it('should refuse a player, and a coach who is not in the channel', async () => {
    const player = fakeDb({ ...inChannel, ...channel('topic'), 'team_members.select': role('player') });
    expect(await deleteChannel(player.db, 'player-1', { channelId: CHANNEL })).toMatchObject({ ok: false, code: 'forbidden' });

    const outside = fakeDb({ ...channel('topic'), 'team_members.select': role('assistant_coach') });
    expect(await deleteChannel(outside.db, 'coach-1', { channelId: CHANNEL })).toMatchObject({ ok: false, code: 'not_found' });
    expect(outside.calls.some((c) => c.table === 'rpc.delete_team_channel')).toBe(false);
  });
});

describe('createTeamChannel', () => {
  it('should create the channel and its members in one database call', async () => {
    const { db, calls } = fakeDb({ 'team_members.select': role('head_coach'), 'rpc.create_team_channel': { data: CHANNEL } });
    const result = await createTeamChannel(db, 'coach-1', {
      teamId: TEAM, channelType: 'topic', name: ' Pitchers ', description: '', membership: 'chosen', memberIds: [OTHER],
    });

    expect(result).toEqual({ ok: true, data: { channelId: CHANNEL } });
    expect(calls.at(-1)).toMatchObject({
      table: 'rpc.create_team_channel',
      payload: {
        p_team_id: TEAM, p_channel_type: 'topic', p_name: 'Pitchers', p_description: null,
        p_membership: 'chosen', p_member_ids: [OTHER], p_actor: 'coach-1',
      },
    });
    expect(calls.some((c) => c.op === 'insert')).toBe(false);
  });

  it('should be a whole-team channel for an app that sends no membership', async () => {
    const { db, calls } = fakeDb({ 'team_members.select': role('head_coach'), 'rpc.create_team_channel': { data: CHANNEL } });
    await createTeamChannel(db, 'coach-1', { teamId: TEAM, channelType: 'announcement', name: 'News' });
    expect(calls.at(-1)?.payload).toMatchObject({ p_membership: 'everyone', p_member_ids: [] });
  });

  it('should explain a pick who has left the team', async () => {
    const { db } = fakeDb({
      'team_members.select': role('head_coach'),
      'rpc.create_team_channel': { error: { code: 'P0001', hint: 'member_not_on_team' } },
    });
    expect(await createTeamChannel(db, 'coach-1', { teamId: TEAM, channelType: 'topic', name: 'X', membership: 'chosen', memberIds: [OTHER] })).toEqual({
      ok: false, code: 'conflict', error: 'Only active members of the team can be added.',
    });
  });

  it('should refuse a topic channel on a plan without them, and non-coaches', async () => {
    mockLoadTeamFeatures.mockResolvedValue(DEFAULT_TIER_FEATURES[SubscriptionTier.FREE as SubscriptionTier]);
    const coach = fakeDb({ 'team_members.select': role('head_coach') });
    expect(await createTeamChannel(coach.db, 'coach-1', { teamId: TEAM, channelType: 'topic', name: 'Hitting' })).toMatchObject({
      ok: false, code: 'forbidden', error: "Topic channels aren't on this team's plan.",
    });
    const parent = fakeDb({ 'team_members.select': role('parent') });
    expect(await createTeamChannel(parent.db, 'parent-1', { teamId: TEAM, channelType: 'announcement', name: 'X' })).toMatchObject({
      ok: false, code: 'forbidden',
    });
  });

  it('should refuse an announcement channel on a plan without team announcements', async () => {
    mockLoadTeamFeatures.mockResolvedValue(DEFAULT_TIER_FEATURES[SubscriptionTier.FREE as SubscriptionTier]);
    const { db, calls } = fakeDb({ 'team_members.select': role('head_coach') });
    expect(await createTeamChannel(db, 'coach-1', { teamId: TEAM, channelType: 'announcement', name: 'News' })).toEqual({
      ok: false,
      code: 'forbidden',
      error: "This team's plan doesn't include Team announcements.",
    });
    expect(calls.some((c) => c.table === 'rpc.create_team_channel')).toBe(false);
  });
});

describe('direct messages', () => {
  it('should list the other active members by last name', async () => {
    const { db, calls } = fakeDb({
      'team_members.select': [role('parent'), { data: [{ user_id: 'u2', role: 'head_coach' }, { user_id: 'u3', role: 'player' }] }],
      'user_profiles.select': [
        { data: null },
        { data: [{ id: 'u2', first_name: 'Zed', last_name: 'Young' }, { id: 'u3', first_name: 'Ann', last_name: 'Coit' }] },
      ],
    });
    const result = await listDmCandidates(db, 'me', { teamId: TEAM });
    if (!result.ok) throw new Error(result.error);

    expect(dmCandidatesResponseSchema.parse(result.data)).toEqual(result.data);
    expect(result.data.people.map((p) => p.lastName)).toEqual(['Coit', 'Young']);
    expect(calls.filter((c) => c.table === 'team_members')[1].filters).toMatchObject({ 'user_id!=': 'me', is_active: true });
  });

  it('should reopen an existing DM instead of creating another', async () => {
    const { db, calls } = fakeDb({
      'team_members.select': [role('parent'), { data: { user_id: OTHER } }],
      'channel_members.select': [{ data: [{ channel_id: CHANNEL }] }, { data: { channel_id: CHANNEL } }],
    });
    expect(await startDirectMessage(db, 'me', { teamId: TEAM, targetUserId: OTHER })).toEqual({ ok: true, data: { channelId: CHANNEL } });
    expect(calls.some((c) => c.op === 'insert')).toBe(false);
  });

  it('should create a DM with both people in it', async () => {
    const { db, calls } = fakeDb({
      'team_members.select': [role('parent'), { data: { user_id: OTHER } }],
      'channel_members.select': { data: [] },
      'channels.insert': { data: { id: CHANNEL } },
    });
    expect(await startDirectMessage(db, 'me', { teamId: TEAM, targetUserId: OTHER })).toEqual({ ok: true, data: { channelId: CHANNEL } });
    expect(calls.find((c) => c.table === 'channel_members' && c.op === 'insert')?.payload).toEqual([
      { channel_id: CHANNEL, user_id: 'me', can_post: true },
      { channel_id: CHANNEL, user_id: OTHER, can_post: true },
    ]);
  });

  it('should refuse DMs on a plan without them, to people off the team, and to yourself', async () => {
    mockLoadTeamFeatures.mockResolvedValue(DEFAULT_TIER_FEATURES[SubscriptionTier.FREE as SubscriptionTier]);
    expect(await startDirectMessage(fakeDb({ 'team_members.select': role('parent') }).db, 'me', { teamId: TEAM, targetUserId: OTHER })).toMatchObject({
      ok: false, code: 'forbidden',
    });

    mockLoadTeamFeatures.mockResolvedValue(DEFAULT_TIER_FEATURES[SubscriptionTier.ALL_STAR as SubscriptionTier]);
    const offTeam = fakeDb({ 'team_members.select': [role('parent'), { data: null }] });
    expect(await startDirectMessage(offTeam.db, 'me', { teamId: TEAM, targetUserId: OTHER })).toMatchObject({ ok: false, code: 'not_found' });

    const admin = fakeDb({ 'user_profiles.select': { data: { is_platform_admin: true } }, 'team_members.select': { data: null } });
    expect(await startDirectMessage(admin.db, 'admin-1', { teamId: TEAM, targetUserId: OTHER })).toMatchObject({
      ok: false, code: 'forbidden', error: 'Direct messages are between members of the team.',
    });

    const self = '55555555-5555-4555-8555-555555555555';
    expect(await startDirectMessage(fakeDb().db, self, { teamId: TEAM, targetUserId: self })).toMatchObject({ ok: false, code: 'invalid' });
  });
});
