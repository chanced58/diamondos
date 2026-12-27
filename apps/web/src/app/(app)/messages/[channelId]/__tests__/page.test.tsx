import type { FakeResult } from '@/lib/services/__tests__/fake-db';
import { fakeDb } from '@/lib/services/__tests__/fake-db';
import ChannelPage from '../page';

let mockDb: ReturnType<typeof fakeDb>['db'];
const mockLoadMessages = jest.fn(async (..._args: unknown[]) => []);
const mockAccess = jest.fn();
jest.mock('@supabase/supabase-js', () => ({ createClient: () => mockDb }));
jest.mock('@/lib/supabase/server', () => ({
  createServerClient: () => ({ auth: { getUser: async () => ({ data: { user: { id: 'me' } } }) } }),
}));
jest.mock('@/lib/user-access', () => ({ getUserAccess: (...args: unknown[]) => mockAccess(...args) }));
jest.mock('@/lib/features/effective-features', () => ({ getTeamFeatures: async () => new Set() }));
jest.mock('next/navigation', () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); } }));
jest.mock('../load-latest-messages', () => ({ loadLatestMessages: (...args: unknown[]) => mockLoadMessages(...args) }));
jest.mock('../MessageThread', () => ({ MessageThread: () => null }));

function open(seats: FakeResult, isCoach = false) {
  mockAccess.mockResolvedValue({ isCoach });
  mockDb = fakeDb({
    'channel_members.select': { data: { can_post: true } },
    'channels.select': { data: { id: 'c1', name: 'General', channel_type: 'topic', team_id: 't1', channel_members: [] } },
    'team_members.select': seats,
  }).db;
  return ChannelPage({ params: { channelId: 'c1' } });
}

beforeEach(() => jest.clearAllMocks());

it('should send away someone whose seat on the team has ended, before reading messages', async () => {
  await expect(open({ data: [{ user_id: 'coach', role: 'head_coach' }] })).rejects.toThrow('redirect /messages');
  expect(mockLoadMessages).not.toHaveBeenCalled();
});

it('should open for an active member, and for a platform admin with no seat', async () => {
  await expect(open({ data: [{ user_id: 'me', role: 'player' }] })).resolves.toBeTruthy();
  await expect(open({ data: [] }, true)).resolves.toBeTruthy();
});

it('should fail, not send a member away, when their membership cannot be read', async () => {
  mockAccess.mockResolvedValue({ isCoach: false });
  mockDb = fakeDb({ 'channel_members.select': { error: { message: 'down' } } }).db;
  await expect(ChannelPage({ params: { channelId: 'c1' } })).rejects.toThrow(/could not read/i);
});
