import { loadChannelBackfill } from '../channel-backfill';
import type { BackfillClient } from '../team-backfill';

type Row = Record<string, unknown>;

/** Resolves like PostgREST for the select/in/eq/gt/order/limit chain; `fail` names tables that error. */
function fakeClient(tables: Record<string, Row[]>, fail: string[] = []) {
  const reads: string[] = [];
  const client = {
    from(table: string) {
      reads.push(table);
      let rows = [...(tables[table] ?? [])];
      let limit = 1000;
      const builder = {
        select: () => builder,
        in: (column: string, values: readonly unknown[]) => { rows = rows.filter((r) => values.includes(r[column])); return builder; },
        eq: () => builder,
        gt: (column: string, value: string) => { rows = rows.filter((r) => String(r[column]) > value); return builder; },
        order: (column: string) => { rows.sort((a, b) => String(a[column]).localeCompare(String(b[column]))); return builder; },
        limit: (n: number) => { limit = Math.min(n, 1000); return builder; },
        then: (resolve: (value: unknown) => unknown) =>
          Promise.resolve(resolve(fail.includes(table) ? { data: null, error: { message: 'boom' } } : { data: rows.slice(0, limit), error: null })),
      };
      return builder;
    },
  };
  return { client: client as unknown as BackfillClient, reads };
}

const messages = (channelId: string, count: number): Row[] =>
  Array.from({ length: count }, (_, i) => ({ id: `${channelId}-${String(i).padStart(5, '0')}`, channel_id: channelId }));
const input = { userId: 'me', localChannelIds: ['old'], pulledChannelIds: [] as string[], skipChannelIds: [] as string[] };

beforeEach(() => { jest.spyOn(console, 'warn').mockImplementation(() => {}); });
afterEach(() => { jest.restoreAllMocks(); });

it('should read a channel the phone lacks with every message in it, past the row limit', async () => {
  const { client } = fakeClient({
    channels: [{ id: 'new' }, { id: 'old' }],
    messages: [...messages('new', 1500), ...messages('old', 3)],
  });
  const result = await loadChannelBackfill(client, input);
  expect(result.channels.map((c) => c.id)).toEqual(['new']);
  expect(result.messages).toHaveLength(1500);
  expect(result.failedChannelIds).toEqual([]);
});

it('should read no messages when the phone has every channel, or a team backfill just read them', async () => {
  const has = fakeClient({ channels: [{ id: 'old' }] });
  expect(await loadChannelBackfill(has.client, input)).toEqual({ channels: [], messages: [], failedChannelIds: [] });
  expect(has.reads).not.toContain('messages');

  const skipped = fakeClient({ channels: [{ id: 'new' }] });
  expect((await loadChannelBackfill(skipped.client, { ...input, skipChannelIds: ['new'] })).channels).toEqual([]);
});

it.each([['channels'], ['messages']])('should hold a new channel back when reading %s fails, not throw', async (table) => {
  const { client } = fakeClient({ channels: [{ id: 'new' }, { id: 'old' }], messages: messages('new', 1) }, [table]);
  const result = await loadChannelBackfill(client, { ...input, pulledChannelIds: ['new', 'old'] });
  expect(result).toEqual({ channels: [], messages: [], failedChannelIds: ['new'] });
});
