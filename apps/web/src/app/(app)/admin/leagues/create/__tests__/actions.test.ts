import { createLeagueAction } from '../actions';
import { fakeDb, type FakeCall } from '@/lib/services/__tests__/fake-db';

const ADMIN = 'admin-1';
const ORG = '22222222-2222-4222-8222-222222222222';

let mockDb: ReturnType<typeof fakeDb>;
const mockGetUser = jest.fn();
jest.mock('@supabase/supabase-js', () => ({ createClient: () => mockDb.db }));
jest.mock('@/lib/supabase/server', () => ({ createServerClient: () => ({ auth: { getUser: mockGetUser } }) }));
jest.mock('next/navigation', () => ({
  redirect: (path: string) => {
    throw new Error(`REDIRECT:${path}`);
  },
}));

function setup(overrides: Record<string, unknown> = {}) {
  mockDb = fakeDb({
    'user_profiles.select': { data: { is_platform_admin: true } },
    'leagues.insert': { data: { id: 'league-1', organization_id: 'auto-org' } },
    'league_staff.insert': {},
    'league_channels.insert': {},
    ...overrides,
  } as never);
}

function form(fields: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.append(key, value);
  return data;
}

const callsOn = (table: string, op: FakeCall['op']) => mockDb.calls.filter((c) => c.table === table && c.op === op);

beforeEach(() => {
  jest.clearAllMocks();
  mockGetUser.mockResolvedValue({ data: { user: { id: ADMIN } }, error: null });
  setup();
});

describe('createLeagueAction', () => {
  it('should insert the league and no league_staff row when no admin email is given', async () => {
    await expect(createLeagueAction(null, form({ name: 'Metro League' }))).rejects.toThrow('REDIRECT:/admin/leagues/league-1');
    expect(callsOn('leagues', 'insert')).toHaveLength(1);
    expect(callsOn('league_staff', 'insert')).toHaveLength(0);
  });

  describe('when an admin email is given for an existing account', () => {
    const OWNER = 'owner-1';
    const profiles = (call: FakeCall) =>
      call.filters.email ? { data: { id: OWNER } } : { data: { is_platform_admin: true } };
    const adminForm = () =>
      form({ name: 'MSBL 18+', organizationId: ORG, adminEmail: 'owner@example.test', adminFirstName: 'Pat', adminLastName: 'Lee' });

    it('should not add a second seat when the person is already admin through the organization', async () => {
      setup({
        'user_profiles.select': profiles,
        'leagues.insert': { data: { id: 'league-1', organization_id: ORG } },
        'league_staff.select': { data: { id: 'seat-1', org_granted: true } },
      });
      await expect(createLeagueAction(null, adminForm())).rejects.toThrow('REDIRECT:/admin/leagues/league-1');
      expect(callsOn('league_staff', 'select')[0].filters).toMatchObject({ league_id: 'league-1', user_id: OWNER });
      expect(callsOn('league_staff', 'insert')).toHaveLength(0);
      expect(callsOn('leagues', 'delete')).toHaveLength(0);
    });

    it('should add the league admin seat when the person holds none yet', async () => {
      setup({
        'user_profiles.select': profiles,
        'leagues.insert': { data: { id: 'league-1', organization_id: ORG } },
        'league_staff.select': { data: null },
      });
      await expect(createLeagueAction(null, adminForm())).rejects.toThrow('REDIRECT:/admin/leagues/league-1');
      expect(callsOn('league_staff', 'insert')[0].payload).toMatchObject({
        league_id: 'league-1',
        user_id: OWNER,
        role: 'league_admin',
      });
    });

    it('should delete the league and report it when reading the seat fails', async () => {
      setup({
        'user_profiles.select': profiles,
        'leagues.insert': { data: { id: 'league-1', organization_id: ORG } },
        'league_staff.select': { error: { message: 'read failed' } },
      });
      expect(await createLeagueAction(null, adminForm())).toBe('Staff lookup failed: read failed');
      expect(callsOn('league_staff', 'insert')).toHaveLength(0);
      expect(callsOn('leagues', 'delete')).toHaveLength(1);
    });
  });

  it('should put the league in the picked organization and leave scheduling off', async () => {
    await expect(createLeagueAction(null, form({ name: 'Metro League', organizationId: ORG }))).rejects.toThrow('REDIRECT');
    expect(callsOn('leagues', 'insert')[0].payload).toMatchObject({ organization_id: ORG, schedules_games: false });
  });

  it('should leave the organization to the trigger when "new organization" is chosen', async () => {
    await expect(createLeagueAction(null, form({ name: 'Metro League', organizationId: '' }))).rejects.toThrow('REDIRECT');
    expect(callsOn('leagues', 'insert')[0].payload).toMatchObject({ organization_id: null });
  });

  it('should save schedules_games true when the checkbox is on', async () => {
    await expect(createLeagueAction(null, form({ name: 'Metro League', schedulesGames: 'on' }))).rejects.toThrow('REDIRECT');
    expect(callsOn('leagues', 'insert')[0].payload).toMatchObject({ schedules_games: true });
  });

  it('should delete the league and its automatic organization when a later step fails', async () => {
    setup({ 'league_channels.insert': { error: { message: 'boom' } } });
    expect(await createLeagueAction(null, form({ name: 'Metro League' }))).toBe('Channel insert failed: boom');
    const leagueDelete = mockDb.calls.findIndex((c) => c.table === 'leagues' && c.op === 'delete');
    const orgDelete = mockDb.calls.findIndex((c) => c.table === 'organizations' && c.op === 'delete');
    expect(leagueDelete).toBeGreaterThan(-1);
    expect(orgDelete).toBeGreaterThan(leagueDelete);
    expect(mockDb.calls[orgDelete].filters).toEqual({ id: 'auto-org', auto_created: true });
  });

  it('should keep a picked organization when a later step fails, even an automatic one', async () => {
    setup({
      'leagues.insert': { data: { id: 'league-1', organization_id: ORG } },
      'league_channels.insert': { error: { message: 'boom' } },
    });
    expect(await createLeagueAction(null, form({ name: 'Metro League', organizationId: ORG }))).toBe(
      'Channel insert failed: boom',
    );
    expect(callsOn('leagues', 'delete')).toHaveLength(1);
    expect(callsOn('organizations', 'delete')).toHaveLength(0);
  });
});
