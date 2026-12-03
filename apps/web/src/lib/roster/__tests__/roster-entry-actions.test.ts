import { saveTeamPlayersAction } from '@/app/(app)/teams/[teamId]/roster/add/actions';
import { saveLeagueTeamPlayersAction } from '@/app/(app)/league/admin/teams/[teamId]/add/actions';
import { saveOpponentPlayersAction } from '@/app/(app)/league/admin/opponent-teams/[opponentTeamId]/add/actions';

const TEAM = '11111111-1111-4111-8111-111111111111';
const P1 = '22222222-2222-4222-8222-222222222222';

const mockRevalidate = jest.fn();
jest.mock('next/cache', () => ({ revalidatePath: (...args: unknown[]) => mockRevalidate(...args) }));
const mockUser: { current: { id: string } | null } = { current: { id: 'u1' } };
jest.mock('@/lib/supabase/server', () => ({
  createServerClient: () => ({ auth: { getUser: async () => ({ data: { user: mockUser.current } }) } }),
}));
jest.mock('@supabase/supabase-js', () => ({ createClient: () => 'db' }));
const mockTeam = jest.fn();
jest.mock('@/lib/services/roster/add-roster-players', () => ({ addRosterPlayers: (...args: unknown[]) => mockTeam(...args) }));
const mockOpponent = jest.fn();
jest.mock('@/lib/services/league-admin/opponent-roster', () => ({
  addOpponentRosterPlayers: (...args: unknown[]) => mockOpponent(...args),
}));

const row = { id: P1, firstName: ' Sam ', lastName: 'Lee', jersey: '7', position: 'shortstop', bats: '', throws: 'left', graduationYear: '2028' };
const base = { id: P1, firstName: 'Sam', lastName: 'Lee', primaryPosition: 'shortstop', bats: null, throws: 'left' };
const teamInput = { teamId: TEAM, players: [{ ...base, jerseyNumber: 7, graduationYear: 2028 }] };

const cases = [
  ['team', saveTeamPlayersAction, mockTeam, teamInput, `/teams/${TEAM}/roster`],
  ['league team', saveLeagueTeamPlayersAction, mockTeam, teamInput, `/league/admin/teams/${TEAM}`],
  ['opponent', saveOpponentPlayersAction, mockOpponent, { opponentTeamId: TEAM, players: [{ ...base, jerseyNumber: '7' }] }, `/league/admin/opponent-teams/${TEAM}`],
] as const;

beforeEach(() => {
  jest.clearAllMocks();
  mockUser.current = { id: 'u1' };
  mockTeam.mockResolvedValue({ ok: true, data: { added: 1 } });
  mockOpponent.mockResolvedValue({ ok: true, data: { added: 1 } });
});

describe.each(cases)('the %s save action', (_name, action, service, input, path) => {
  it('should convert the rows, save, and refresh the roster', async () => {
    expect(await action(TEAM, [row])).toEqual({ ok: true });
    expect(service).toHaveBeenCalledWith('db', 'u1', input);
    expect(mockRevalidate).toHaveBeenCalledWith(path);
  });

  it('should pass on a refusal and the row it names', async () => {
    service.mockResolvedValue({ ok: false, code: 'conflict', error: 'Taken.', playerId: P1 });
    expect(await action(TEAM, [row])).toEqual({ ok: false, error: 'Taken.', playerId: P1 });
    service.mockResolvedValue({ ok: false, code: 'forbidden', error: 'No.' });
    expect(await action(TEAM, [row])).toEqual({ ok: false, error: 'No.' });
    expect(mockRevalidate).not.toHaveBeenCalled();
  });

  it('should say when a failed save may still have gone through', async () => {
    service.mockResolvedValue({ ok: false, code: 'failed', error: 'Try later.' });
    expect(await action(TEAM, [row])).toEqual({ ok: false, error: 'Try later.', uncertain: true });
  });

  it('should refuse a signed-out caller', async () => {
    mockUser.current = null;
    expect(await action(TEAM, [row])).toMatchObject({ ok: false, error: expect.stringContaining('log in') });
    expect(service).not.toHaveBeenCalled();
  });

  it.each([
    ['rows that are not a list', TEAM, 'x'],
    ['a null row', TEAM, [null]],
    ['a row with a number cell', TEAM, [{ ...row, jersey: 7 }]],
    ['too many rows', TEAM, Array(101).fill(row)],
    ['a malformed team id', 'nope', [row]],
    ['a team id that is not text', { id: TEAM }, [row]],
  ])('should refuse %s', async (_case, teamId, rows) => {
    expect(await action(teamId, rows)).toMatchObject({ ok: false });
    expect(service).not.toHaveBeenCalled();
  });
});
