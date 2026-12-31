// Run with: deno test supabase/functions/_shared/resolve-features.test.ts
import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { teamHasFeature, type FeatureClient } from './resolve-features.ts';

interface Stub {
  rows?: { feature: string; enabled: boolean }[];
  rpcError?: unknown;
  tier?: string;
}

function stubClient(stub: Stub): FeatureClient {
  return {
    rpc: () =>
      Promise.resolve({ data: stub.rpcError ? null : (stub.rows ?? []), error: stub.rpcError ?? null }),
    from: (table: string) => {
      const builder: Record<string, unknown> = {};
      builder.select = () => builder;
      builder.in = () => builder;
      builder.limit = () => builder;
      builder.eq = () => builder;
      builder.maybeSingle = () =>
        Promise.resolve({
          data: table === 'subscriptions' && stub.tier ? { tier: stub.tier } : null,
          error: null,
        });
      return builder;
    },
  } as unknown as FeatureClient;
}

Deno.test('an enabled row for the feature gives true', async () =>
  assertEquals(
    await teamHasFeature(stubClient({ rows: [{ feature: 'pitch_count_compliance', enabled: true }] }), 'team-1', 'pitch_count_compliance'),
    true,
  ));

Deno.test('a disabled row for the feature gives false, whatever the tier', async () =>
  assertEquals(
    await teamHasFeature(
      stubClient({ rows: [{ feature: 'pitch_count_compliance', enabled: false }], tier: 'pro' }),
      'team-1',
      'pitch_count_compliance',
    ),
    false,
  ));

for (const tier of ['pro', 'all_star']) {
  Deno.test(`an RPC error on a ${tier} team falls back to true and reports the failure`, async () => {
    const reported: unknown[] = [];
    const result = await teamHasFeature(
      stubClient({ rpcError: { message: 'boom' }, tier }),
      'team-1',
      'pitch_count_compliance',
      (error) => {
        reported.push(error);
      },
    );
    assertEquals(result, true);
    assertEquals(reported.length, 1);
  });
}

Deno.test('an RPC error on a starter team falls back to false', async () =>
  assertEquals(
    await teamHasFeature(stubClient({ rpcError: { message: 'boom' }, tier: 'starter' }), 'team-1', 'pitch_count_compliance'),
    false,
  ));

Deno.test('an RPC error on a free team falls back to false', async () =>
  assertEquals(
    await teamHasFeature(stubClient({ rpcError: { message: 'boom' } }), 'team-1', 'pitch_count_compliance'),
    false,
  ));
