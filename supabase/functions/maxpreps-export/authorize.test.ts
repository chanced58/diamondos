// Run with: deno test supabase/functions/maxpreps-export/authorize.test.ts
import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import type { FeatureClient } from '../_shared/resolve-features.ts';
import { authorizeExportCaller } from './authorize.ts';

interface Stub {
  role?: string | null;
  membershipError?: unknown;
  features?: string[];
}

function stubClient(stub: Stub): FeatureClient {
  return {
    rpc: () =>
      Promise.resolve({ data: (stub.features ?? []).map((feature) => ({ feature, enabled: true })), error: null }),
    from: (table: string) => {
      const builder: Record<string, unknown> = {};
      builder.select = () => builder;
      builder.in = () => builder;
      builder.limit = () => builder;
      builder.eq = () => builder;
      builder.maybeSingle = () =>
        Promise.resolve(
          table === 'team_members'
            ? { data: stub.role ? { role: stub.role } : null, error: stub.membershipError ?? null }
            : { data: null, error: null },
        );
      return builder;
    },
  } as unknown as FeatureClient;
}

Deno.test('a coach of a team with the feature may export', async () =>
  assertEquals(await authorizeExportCaller(stubClient({ role: 'assistant_coach', features: ['maxpreps_export'] }), 'u1', 't1'), null));

Deno.test('a parent, player or stranger may not', async () => {
  for (const role of ['parent', 'player', 'scorekeeper', null]) {
    const refusal = await authorizeExportCaller(stubClient({ role, features: ['maxpreps_export'] }), 'u1', 't1');
    assertEquals(refusal?.status, 403);
  }
});

Deno.test("a coach of a team whose plan lacks the feature may not", async () =>
  assertEquals(await authorizeExportCaller(stubClient({ role: 'head_coach', features: ['push_notifications'] }), 'u1', 't1'), {
    status: 403,
    error: "This team's plan doesn't include MaxPreps export.",
  }));

Deno.test('a failed membership read refuses with 500', async () => {
  const originalError = console.error;
  console.error = () => {};
  try {
    const refusal = await authorizeExportCaller(stubClient({ membershipError: { message: 'boom' } }), 'u1', 't1');
    assertEquals(refusal?.status, 500);
  } finally {
    console.error = originalError;
  }
});
