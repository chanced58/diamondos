// Run with: deno test supabase/functions/message-notifications/handler.test.ts
import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { handleMessageCall, type MessageClient, type PushRequest } from './handler.ts';

const NOW = Date.parse('2027-04-10T20:00:00Z');
const ALL = ['push_notifications', 'announcement_channels', 'direct_messages', 'topic_channels'];

interface Setup {
  channelType?: string;
  body?: string;
  createdAt?: string;
  composedAt?: string | null;
  deletedAt?: string | null;
  features?: string[];
  channelMembers?: string[];
  teamMembers?: string[];
  profile?: { first_name: string | null; last_name: string | null } | null;
  /** Tables whose read fails. */
  failing?: string[];
  missing?: boolean;
  pushError?: unknown;
  /** What push-notifications says it did. */
  delivery?: { sent: number; failed: number };
}

function setup(options: Setup = {}) {
  const pushes: PushRequest[] = [];
  const reported: Record<string, unknown>[] = [];
  const rows: Record<string, unknown> = {
    messages: options.missing ? null : {
      id: 'm1',
      sender_id: 'coach',
      body: options.body ?? 'Practice moved',
      created_at: options.createdAt ?? '2027-04-10T19:59:00Z',
      composed_at: options.composedAt ?? null,
      deleted_at: options.deletedAt ?? null,
      channels: { id: 'c1', team_id: 't1', channel_type: options.channelType ?? 'announcement', teams: { name: 'Huskies' } },
    },
    channel_members: (options.channelMembers ?? ['coach', 'player', 'parent']).map((user_id) => ({ user_id })),
    team_members: (options.teamMembers ?? ['coach', 'player', 'parent']).map((user_id) => ({ user_id })),
    user_profiles: options.profile === undefined ? { first_name: 'Sam', last_name: 'Lee' } : options.profile,
  };
  const db = {
    rpc: () => Promise.resolve({ data: (options.features ?? ALL).map((feature) => ({ feature, enabled: true })), error: null }),
    from(table: string) {
      const run = () =>
        options.failing?.includes(table) ? { data: null, error: { message: `${table} down` } } : { data: rows[table], error: null };
      const query = {
        select: () => query,
        eq: () => query,
        maybeSingle: () => Promise.resolve(run()),
        then: (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) => Promise.resolve(run()).then(resolve, reject),
      };
      return query;
    },
  } as unknown as MessageClient;
  const deps = {
    db,
    sendPush: (request: PushRequest) => {
      pushes.push(request);
      return Promise.resolve({ error: options.pushError ?? null, ...(options.delivery ?? { sent: 2, failed: 0 }) });
    },
    reportError: (_error: unknown, details: Record<string, unknown>) => {
      reported.push(details);
      return Promise.resolve();
    },
    nowMs: NOW,
  };
  return { deps, pushes, reported };
}

const call = (options: Setup = {}) => {
  const s = setup(options);
  return handleMessageCall({ messageId: 'm1' }, s.deps).then((result) => ({ ...s, result }));
};

Deno.test('should push an announcement to everyone but its sender, titled with the team', async () => {
  const { pushes, result } = await call();
  assertEquals(result.status, 200);
  assertEquals(pushes, [{
    userIds: ['player', 'parent'],
    title: 'Huskies',
    body: 'Sam Lee: Practice moved',
    data: { kind: 'message', channelId: 'c1' },
  }]);
});

Deno.test('should title a direct message with its sender', async () => {
  const { pushes } = await call({ channelType: 'direct', channelMembers: ['coach', 'player'] });
  assertEquals([pushes[0].title, pushes[0].body, pushes[0].userIds], ['Sam Lee', 'Practice moved', ['player']]);
});

Deno.test('should leave out channel members who are no longer on the team', async () => {
  const { pushes } = await call({ teamMembers: ['coach', 'player'] });
  assertEquals(pushes[0].userIds, ['player']);
});

Deno.test('should cut a long message to 150 characters', async () => {
  const { pushes } = await call({ channelType: 'direct', body: 'x'.repeat(200) });
  assertEquals(pushes[0].body, `${'x'.repeat(149)}…`);
});

Deno.test('should still push when the sender has no name saved', async () => {
  assertEquals((await call({ profile: null })).pushes[0].body, 'Practice moved');
  assertEquals((await call({ profile: null, channelType: 'direct' })).pushes[0].title, 'New message');
});

const silent: [string, Setup][] = [
  ['a topic channel', { channelType: 'topic' }],
  ['a deleted message', { deletedAt: '2027-04-10T19:59:30Z' }],
  ['a message sent 7 hours ago', { createdAt: '2027-04-10T13:00:00Z' }],
  // Saved just now, when the phone came back online.
  ['a message written 7 hours ago with no signal', { composedAt: '2027-04-10T13:00:00Z' }],
  ['a message that no longer exists', { missing: true }],
  ['a plan without push notifications', { features: ['announcement_channels'] }],
  ['a plan without team announcements', { features: ['push_notifications', 'direct_messages'] }],
  ['a plan without direct messages', { channelType: 'direct', features: ['push_notifications', 'announcement_channels'] }],
  ['a channel with nobody else in it', { channelMembers: ['coach'] }],
];
for (const [name, options] of silent) {
  Deno.test(`should send nothing for ${name}`, async () => {
    const { pushes, reported, result } = await call(options);
    assertEquals([result.status, pushes.length, reported.length], [200, 0, 0]);
  });
}

Deno.test('should refuse a call without a message id', async () => {
  assertEquals((await handleMessageCall({}, setup().deps)).status, 400);
  assertEquals((await handleMessageCall(null, setup().deps)).status, 400);
});

for (const table of ['messages', 'channel_members', 'team_members']) {
  Deno.test(`should report and answer 500 when ${table} can't be read`, async () => {
    const { pushes, reported, result } = await call({ failing: [table] });
    assertEquals([result.status, pushes.length, reported.length], [500, 0, 1]);
  });
}

Deno.test('should report a push that fails', async () => {
  const { reported, result } = await call({ pushError: { message: 'down' } });
  assertEquals([result.status, reported.length], [500, 1]);
});

Deno.test('should push a message that waited a few minutes for signal', async () => {
  assertEquals((await call({ composedAt: '2027-04-10T19:50:00Z' })).pushes.length, 1);
});

Deno.test('should fail the job when Expo refused every push', async () => {
  const { reported, result } = await call({ delivery: { sent: 0, failed: 2 } });
  assertEquals([result.status, reported.length], [500, 1]);
});

Deno.test('should count as done when nobody has a phone registered, or only some pushes failed', async () => {
  assertEquals((await call({ delivery: { sent: 0, failed: 0 } })).result.status, 200);
  const partial = await call({ delivery: { sent: 1, failed: 1 } });
  assertEquals([partial.result.status, partial.result.body.failed], [200, 1]);
});
