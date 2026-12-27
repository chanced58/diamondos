import { DEFAULT_TIER_FEATURES, SubscriptionTier } from '@baseball/shared';
import { fakeDb } from '@/lib/services/__tests__/fake-db';
import { postEventAlert } from '../notify';

/** The channel holds the coach and a parent, both active on the team. */
const PEOPLE = {
  'channel_members.select': { data: [{ user_id: 'coach' }, { user_id: 'parent' }] },
  'team_members.select': { data: [{ user_id: 'parent' }] },
};
const mockReportError = jest.fn();
jest.mock('@/lib/errors/report-error', () => ({ reportError: (...args: unknown[]) => mockReportError(...args) }));

const mockLoadFeatures = jest.fn();
jest.mock('@/lib/features/effective-features', () => ({ loadFeaturesWithTier: (...args: unknown[]) => mockLoadFeatures(...args) }));
/** The team's plan as read; a null tier is the fallback guess after a failed read. */
const plan = (tier: SubscriptionTier, read = true) =>
  mockLoadFeatures.mockResolvedValue(new Map([['team', { features: DEFAULT_TIER_FEATURES[tier], tier: read ? tier : null }]]));

beforeEach(() => {
  jest.clearAllMocks();
  plan(SubscriptionTier.STARTER);
});

it('should post to the oldest announcement channel when a team has several', async () => {
  const { db, calls } = fakeDb({ ...PEOPLE, 'channels.select': { data: [{ id: 'first', membership: 'everyone' }, { id: 'second', membership: 'everyone' }] } });

  expect(await postEventAlert(db, 'team', 'coach', 'Game moved')).toBeNull();

  expect(calls.find((c) => c.table === 'channels')?.orders).toEqual(['created_at']);
  expect(calls.filter((c) => c.op === 'insert').map((c) => c.payload)).toEqual([
    { channel_id: 'first', sender_id: 'coach', body: 'Game moved' },
  ]);
  expect(mockReportError).not.toHaveBeenCalled();
});

it('should skip a chosen-people channel, which not everyone would hear', async () => {
  const { db, calls } = fakeDb({ 'channels.select': { data: [{ id: 'coaches', membership: 'chosen' }, { id: 'all', membership: 'everyone' }] } });
  await postEventAlert(db, 'team', 'coach', 'Game moved');
  expect(calls.find((c) => c.op === 'insert')?.payload).toMatchObject({ channel_id: 'all' });
});

it('should report, and post nowhere, when every announcement channel is for chosen people', async () => {
  const { db, calls } = fakeDb({ 'channels.select': { data: [{ id: 'coaches', membership: 'chosen' }] } });
  expect(await postEventAlert(db, 'team', 'coach', 'Game moved')).toBe('no_team_channel');
  expect(calls.some((c) => c.op === 'insert')).toBe(false);
  expect(mockReportError).toHaveBeenCalledWith('messages.alert', expect.any(Error), { teamId: 'team', userId: 'coach' });
});

it('should post nothing for a team with no announcement channel', async () => {
  const { db, calls } = fakeDb({ 'channels.select': { data: [] } });
  expect(await postEventAlert(db, 'team', 'coach', 'Game moved')).toBe('no_team_channel');
  expect(calls.some((c) => c.op === 'insert')).toBe(false);
  expect(mockReportError).not.toHaveBeenCalled();
});

it.each([
  ['the channel read', { 'channels.select': { error: { message: 'down' } } }],
  ['the post', { 'channels.select': { data: [{ id: 'first', membership: 'everyone' }] }, 'messages.insert': { error: { message: 'down' } } }],
])('should report %s failing without throwing', async (_name, results) => {
  const { db } = fakeDb(results);
  await expect(postEventAlert(db, 'team', 'coach', 'Game moved')).resolves.toBe('failed');
  expect(mockReportError).toHaveBeenCalledWith('messages.alert', { message: 'down' }, { teamId: 'team', userId: 'coach' });
});

describe('when the post reaches no one', () => {
  const channel = { 'channels.select': { data: [{ id: 'all', membership: 'everyone' }] } };

  it.each([
    ['only the sender is in the channel', { 'channel_members.select': { data: [{ user_id: 'coach' }] } }],
    ['the others in it are not active on the team', { ...PEOPLE, 'team_members.select': { data: [] } }],
  ])('should post it for people who join later, and say so, when %s', async (_name, people) => {
    const { db, calls } = fakeDb({ ...channel, ...people });
    expect(await postEventAlert(db, 'team', 'coach', 'Game moved')).toBe('no_recipients');
    expect(calls.find((c) => c.op === 'insert')?.payload).toMatchObject({ channel_id: 'all' });
    expect(mockReportError).not.toHaveBeenCalled();
  });

  it('should look only for active members of the team other than the sender', async () => {
    const { db, calls } = fakeDb({ ...channel, ...PEOPLE });
    expect(await postEventAlert(db, 'team', 'coach', 'Game moved')).toBeNull();
    expect(calls.find((c) => c.table === 'team_members')?.filters).toEqual({ team_id: 'team', is_active: true, user_id: ['parent'] });
  });

  it.each(['channel_members.select', 'team_members.select'])('should say it is unconfirmed when %s fails: the post is up', async (read) => {
    const { db } = fakeDb({ ...channel, ...PEOPLE, [read]: { error: { message: 'down' } } });
    expect(await postEventAlert(db, 'team', 'coach', 'Game moved')).toBe('unconfirmed');
    expect(mockReportError).toHaveBeenCalledWith('messages.alert', { message: 'down' }, { teamId: 'team', userId: 'coach' });
  });
});

describe('for a team whose plan has no announcements', () => {
  beforeEach(() => { plan(SubscriptionTier.FREE); });

  it('should keep the post for an upgrade, and say no one can see it', async () => {
    const { db, calls } = fakeDb({ ...PEOPLE, 'channels.select': { data: [{ id: 'all', membership: 'everyone' }] } });
    expect(await postEventAlert(db, 'team', 'coach', 'Game moved')).toBe('plan');
    expect(mockLoadFeatures).toHaveBeenCalledWith(db, 'team', ['team']);
    expect(calls.find((c) => c.op === 'insert')?.payload).toMatchObject({ channel_id: 'all', body: 'Game moved' });
  });

  it('should give the plan as the reason when there is no channel either', async () => {
    const { db } = fakeDb({ 'channels.select': { data: [] } });
    expect(await postEventAlert(db, 'team', 'coach', 'Game moved')).toBe('plan');
  });
});

describe('when the plan cannot be read', () => {
  beforeEach(() => mockLoadFeatures.mockRejectedValue(new Error('down')));

  it('should say it is unconfirmed, not fail the saved change or claim success', async () => {
    const { db } = fakeDb({ ...PEOPLE, 'channels.select': { data: [{ id: 'all', membership: 'everyone' }] } });
    expect(await postEventAlert(db, 'team', 'coach', 'Game moved')).toBe('unconfirmed');
    expect(mockReportError).toHaveBeenCalledWith('messages.alert', expect.any(Error), { teamId: 'team', userId: 'coach' });
  });

  it.each([SubscriptionTier.FREE, SubscriptionTier.STARTER])('should not trust the fallback guess of a %s plan', async (tier) => {
    plan(tier, false);
    const { db } = fakeDb({ ...PEOPLE, 'channels.select': { data: [{ id: 'all', membership: 'everyone' }] } });
    expect(await postEventAlert(db, 'team', 'coach', 'Game moved')).toBe('unconfirmed');
  });

  it('should keep a reason it does know', async () => {
    const { db } = fakeDb({ 'channels.select': { data: [] } });
    expect(await postEventAlert(db, 'team', 'coach', 'Game moved')).toBe('no_team_channel');
  });
});
