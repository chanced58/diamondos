import { Feature } from '@baseball/shared';
import { fakeDb, type FakeResult } from '@/lib/services/__tests__/fake-db';
import { postAnnouncementAction } from '../announce-actions';

let mockDb: ReturnType<typeof fakeDb>['db'];
jest.mock('@supabase/supabase-js', () => ({ createClient: () => mockDb }));
jest.mock('@/lib/supabase/server', () => ({
  createServerClient: () => ({ auth: { getUser: async () => ({ data: { user: { id: 'coach' } } }) } }),
}));
jest.mock('next/cache', () => ({ revalidatePath: () => undefined }));
jest.mock('@/lib/features/effective-features', () => ({ loadTeamFeatures: async () => new Set([Feature.ANNOUNCEMENT_CHANNELS]) }));

/** A team with a coaches' channel and one for everyone; `seats` are the poster's own channels. */
async function post(seats: FakeResult, channelId?: string) {
  const { db, calls } = fakeDb({
    'team_members.select': { data: { role: 'assistant_coach' } },
    'channels.select': (call) => (call.filters.id ? { data: { id: call.filters.id } } : { data: [{ id: 'coaches' }, { id: 'ann' }] }),
    'channel_members.select': seats,
  });
  mockDb = db;
  const form = new FormData();
  form.set('teamId', 'team');
  form.set('body', 'Rain delay');
  if (channelId) form.set('channelId', channelId);
  const answer = await postAnnouncementAction(null, form);
  return { answer, posted: calls.find((c) => c.table === 'messages')?.payload };
}

it('should post in the oldest channel the coach can post in when none is named', async () => {
  const { answer, posted } = await post({ data: [{ channel_id: 'ann' }] });
  expect(answer).toBe('sent');
  expect(posted).toEqual({ channel_id: 'ann', sender_id: 'coach', body: 'Rain delay' });
});

it('should refuse a channel the coach was taken out of', async () => {
  const { answer, posted } = await post({ data: [{ channel_id: 'ann' }] }, 'coaches');
  expect(answer).toBe("You can't post in this channel.");
  expect(posted).toBeUndefined();
});
