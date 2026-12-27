import { fakeDb } from '@/lib/services/__tests__/fake-db';
import { postEventAlert } from '../notify';

const mockReportError = jest.fn();
jest.mock('@/lib/errors/report-error', () => ({ reportError: (...args: unknown[]) => mockReportError(...args) }));

beforeEach(() => jest.clearAllMocks());

it('should post to the oldest announcement channel when a team has several', async () => {
  const { db, calls } = fakeDb({ 'channels.select': { data: [{ id: 'first', membership: 'everyone' }, { id: 'second', membership: 'everyone' }] } });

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
