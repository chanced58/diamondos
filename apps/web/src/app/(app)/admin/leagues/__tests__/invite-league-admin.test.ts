import { inviteLeagueAdminAction } from '../actions';
import { fakeDb, type FakeCall } from '@/lib/services/__tests__/fake-db';

let mockDb: ReturnType<typeof fakeDb>;
const mockGetUser = jest.fn();
const mockRevalidate = jest.fn();
jest.mock('@supabase/supabase-js', () => ({ createClient: () => mockDb.db }));
jest.mock('@/lib/supabase/server', () => ({ createServerClient: () => ({ auth: { getUser: mockGetUser } }) }));
jest.mock('next/cache', () => ({ revalidatePath: (...args: unknown[]) => mockRevalidate(...args) }));

function setup(overrides: Record<string, unknown> = {}) {
  mockDb = fakeDb({
    'user_profiles.select': { data: { id: 'invitee', is_platform_admin: true } },
    'leagues.insert': { data: { id: 'league-1', organization_id: 'auto-org' } },
    'league_staff.insert': {},
    'league_channels.insert': {},
    'subscriptions.insert': {},
    ...overrides,
  } as never);
}

function form(extra: Record<string, string> = {}) {
  const data = new FormData();
  const fields = { email: 'jane@league.org', firstName: 'Jane', lastName: 'Doe', ...extra };
  for (const [key, value] of Object.entries(fields)) data.append(key, value);
  return data;
}

const callsOn = (table: string, op: FakeCall['op']) => mockDb.calls.filter((c) => c.table === table && c.op === op);

beforeEach(() => {
  jest.clearAllMocks();
  mockGetUser.mockResolvedValue({ data: { user: { id: 'admin-1' } }, error: null });
  setup();
});

describe('inviteLeagueAdminAction', () => {
  it('should create the league with scheduling off and revalidate organizations', async () => {
    expect(await inviteLeagueAdminAction(null, form())).toMatch(/^ok:/);
    expect(callsOn('leagues', 'insert')[0].payload).toMatchObject({ schedules_games: false });
    expect(mockRevalidate).toHaveBeenCalledWith('/admin/organizations', 'layout');
  });

  it('should insert schedules_games true when the checkbox is on', async () => {
    await inviteLeagueAdminAction(null, form({ schedulesGames: 'on' }));
    expect(callsOn('leagues', 'insert')[0].payload).toMatchObject({ schedules_games: true });
  });

  it('should delete the league and then its automatic organization when a later step fails', async () => {
    setup({ 'subscriptions.insert': { error: { message: 'boom' } } });
    expect(await inviteLeagueAdminAction(null, form())).toBe('Subscription creation failed: boom');
    const leagueDelete = mockDb.calls.findIndex((c) => c.table === 'leagues' && c.op === 'delete');
    const orgDelete = mockDb.calls.findIndex((c) => c.table === 'organizations' && c.op === 'delete');
    expect(leagueDelete).toBeGreaterThan(-1);
    expect(orgDelete).toBeGreaterThan(leagueDelete);
    expect(mockDb.calls[orgDelete].filters).toEqual({ id: 'auto-org', auto_created: true });
    expect(mockRevalidate).not.toHaveBeenCalled();
  });
});
