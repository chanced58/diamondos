import { togglePlatformAdminAction } from '../actions';
import { fakeDb, type FakeCall } from '@/lib/services/__tests__/fake-db';

const ADMIN = 'admin-1';
const TARGET = 'user-2';

let mockDb: ReturnType<typeof fakeDb>;
const mockGetUser = jest.fn();
jest.mock('@supabase/supabase-js', () => ({ createClient: () => mockDb.db }));
jest.mock('@/lib/supabase/server', () => ({ createServerClient: () => ({ auth: { getUser: mockGetUser } }) }));
jest.mock('next/cache', () => ({ revalidatePath: jest.fn() }));

function setup(overrides: Record<string, unknown> = {}) {
  mockDb = fakeDb({
    'user_profiles.select': { data: { is_platform_admin: true } },
    'user_profiles.update': {},
    'organization_staff.select': { data: [] },
    'league_staff.select': { data: [] },
    'tournament_teams.select': { data: [] },
    'team_members.delete': {},
    ...overrides,
  } as never);
}

function promoteForm() {
  const data = new FormData();
  data.append('userId', TARGET);
  data.append('currentValue', 'false');
  return data;
}

const callsOn = (table: string, op: FakeCall['op']) => mockDb.calls.filter((c) => c.table === table && c.op === op);

beforeEach(() => {
  jest.clearAllMocks();
  mockGetUser.mockResolvedValue({ data: { user: { id: ADMIN } } });
  setup();
});

describe('togglePlatformAdminAction', () => {
  it('should promote a user who holds no organization or league seat', async () => {
    expect(await togglePlatformAdminAction(null, promoteForm())).toBeNull();
    expect(callsOn('user_profiles', 'update')[0].payload).toEqual({ is_platform_admin: true });
  });

  it('should refuse to promote a user who holds a seat, naming it, and change nothing', async () => {
    setup({ 'league_staff.select': { data: [{ org_granted: false, direct_role: null, leagues: { name: 'Metro League' } }] } });
    expect(await togglePlatformAdminAction(null, promoteForm())).toBe(
      'This user is league staff in Metro League. Remove them from those seats first, then make them a platform admin.',
    );
    expect(callsOn('user_profiles', 'update')).toHaveLength(0);
    expect(callsOn('team_members', 'delete')).toHaveLength(0);
  });

  it('should not check seats when taking platform admin away', async () => {
    const data = new FormData();
    data.append('userId', TARGET);
    data.append('currentValue', 'true');
    expect(await togglePlatformAdminAction(null, data)).toBeNull();
    expect(callsOn('league_staff', 'select')).toHaveLength(0);
    expect(callsOn('user_profiles', 'update')[0].payload).toEqual({ is_platform_admin: false });
  });
});
