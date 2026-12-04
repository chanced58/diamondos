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
