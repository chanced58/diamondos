import { inviteLeagueAdminAction } from '../actions';
import { fakeDb, type FakeCall } from '@/lib/services/__tests__/fake-db';

let mockDb: ReturnType<typeof fakeDb>;
const mockGetUser = jest.fn();
const mockRevalidate = jest.fn();
jest.mock('@supabase/supabase-js', () => ({ createClient: () => mockDb.db }));
jest.mock('@/lib/supabase/server', () => ({ createServerClient: () => ({ auth: { getUser: mockGetUser } }) }));
jest.mock('next/cache', () => ({ revalidatePath: (...args: unknown[]) => mockRevalidate(...args) }));
const mockSetPlan = jest.fn();
jest.mock('@/lib/services/billing/plans', () => ({ setPlan: (...args: unknown[]) => mockSetPlan(...args) }));

function setup(overrides: Record<string, unknown> = {}) {
  mockDb = fakeDb({
    'user_profiles.select': { data: { id: 'invitee', is_platform_admin: true } },
    'leagues.insert': { data: { id: 'league-1', organization_id: 'auto-org' } },
    'league_staff.insert': {},
    'league_channels.insert': {},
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
  mockSetPlan.mockResolvedValue({ ok: true, data: { subscriptionId: 'sub-1' } });
  setup();
});

describe('inviteLeagueAdminAction', () => {
  it('should create the league with scheduling off and revalidate organizations', async () => {
    expect(await inviteLeagueAdminAction(null, form())).toMatch(/^ok:/);
    expect(callsOn('leagues', 'insert')[0].payload).toMatchObject({ schedules_games: false });
    expect(mockRevalidate).toHaveBeenCalledWith('/admin/organizations', 'layout');
  });

  it("should set the league's plan through setPlan", async () => {
    await inviteLeagueAdminAction(null, form({ tier: 'pro' }));
    expect(mockSetPlan).toHaveBeenCalledWith(mockDb.db, 'admin-1', {
      entityType: 'league',
      entityId: 'league-1',
      tier: 'pro',
      status: 'active',
      createOnly: true,
    });
  });

  it('should insert schedules_games true when the checkbox is on', async () => {
    await inviteLeagueAdminAction(null, form({ schedulesGames: 'on' }));
    expect(callsOn('leagues', 'insert')[0].payload).toMatchObject({ schedules_games: true });
  });

  it('should delete the league and then its automatic organization when a later step fails', async () => {
    mockSetPlan.mockResolvedValue({ ok: false, code: 'failed', error: 'boom' });
    expect(await inviteLeagueAdminAction(null, form())).toBe('Subscription creation failed: boom');
    const leagueDelete = mockDb.calls.findIndex((c) => c.table === 'leagues' && c.op === 'delete');
    const orgDelete = mockDb.calls.findIndex((c) => c.table === 'organizations' && c.op === 'delete');
    expect(leagueDelete).toBeGreaterThan(-1);
    expect(orgDelete).toBeGreaterThan(leagueDelete);
    expect(mockDb.calls[orgDelete].filters).toEqual({ id: 'auto-org', auto_created: true });
    expect(mockRevalidate).not.toHaveBeenCalled();
  });
});
