import { fakeDb } from '@/lib/services/__tests__/fake-db';
import { loadLatestMessages } from '../load-latest-messages';

it('should load the newest page of a long channel, oldest first', async () => {
  const order = jest.fn();
  const limit = jest.fn();
  // The server answers newest first.
  const newest = [{ id: 'm60', user_profiles: null }, { id: 'm59', user_profiles: [{ first_name: 'Sam', last_name: 'Lee' }] }];
  const builder: Record<string, unknown> = {
    select: () => builder,
    eq: () => builder,
    is: () => builder,
    order: (...args: unknown[]) => { order(...args); return builder; },
    limit: async (n: number) => { limit(n); return { data: newest, error: null }; },
  };

  const messages = await loadLatestMessages({ from: () => builder } as never, 'c1');

  expect(order).toHaveBeenCalledWith('created_at', { ascending: false });
  expect(limit).toHaveBeenCalledWith(50);
  expect(messages.map((m) => m.id)).toEqual(['m59', 'm60']);
  expect(messages[0].user_profiles).toEqual({ first_name: 'Sam', last_name: 'Lee' });
});

it('should fail loudly rather than show an empty channel', async () => {
  const { db } = fakeDb({ 'messages.select': { error: { message: 'down' } } });
  await expect(loadLatestMessages(db, 'c1')).rejects.toMatchObject({ message: 'down' });
});
