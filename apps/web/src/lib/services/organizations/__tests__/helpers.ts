import { fakeDb, type FakeCall, type FakeResult, type FakeResultFor } from '../../__tests__/fake-db';

export const ORG_ID = '11111111-1111-4111-8111-111111111111';
export const LEAGUE_ID = '22222222-2222-4222-8222-222222222222';
export const STAFF_ID = '33333333-3333-4333-8333-333333333333';
export const ACTOR = 'actor-1';

/** The actor's active organization seat, as authorizeOrganizationAdmin reads it. */
export const orgSeat: FakeResult = { data: { organizations: { id: ORG_ID, name: 'Valley Baseball', slug: 'valley-baseball' } } };
export const platformAdmin: FakeResult = { data: { is_platform_admin: true } };

/**
 * fakeDb plus `auth.admin.inviteUserByEmail`, `rpc` (find_auth_user_id_by_email:
 * no account unless `authLookup` says otherwise) and readers for what was written.
 */
export function orgDb(
  results: Record<string, FakeResult | FakeResult[] | FakeResultFor> = {},
  invite: { userId?: string; error?: unknown } = {},
  authLookup: FakeResult = { data: null },
) {
  const fake = fakeDb(results);
  const inviteUserByEmail = jest.fn().mockResolvedValue(
    invite.error ? { data: { user: null }, error: invite.error } : { data: { user: { id: invite.userId ?? 'invited-1' } }, error: null },
  );
  const rpc = jest.fn().mockResolvedValue({ data: authLookup.data ?? null, error: authLookup.error ?? null });
  Object.assign(fake.db, { auth: { admin: { inviteUserByEmail } }, rpc });
  const of = (table: string, op: FakeCall['op']) => fake.calls.filter((c) => c.table === table && c.op === op);
  return {
    ...fake,
    inviteUserByEmail,
    rpc,
    insertedInto: (table: string) => of(table, 'insert').map((c) => c.payload),
    updatedIn: (table: string) => of(table, 'update').map((c) => ({ payload: c.payload, filters: c.filters })),
    deletedFrom: (table: string) => of(table, 'delete').map((c) => c.filters.id),
  };
}
