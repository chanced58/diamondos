import type { CreateTournamentInput } from '@baseball/shared';
import type { ApiClient } from '../../../lib/api-client';
import { createTournament, fetchAdminTournaments, fetchIsPlatformAdmin, fetchTournaments } from '../tournaments-api';

const mockSelect = jest.fn();
const mockRows = jest.fn();
const mockCreated = jest.fn();
jest.mock('../../../lib/supabase', () => ({
  getSupabaseClient: () => ({
    from: () => ({
      select: (columns: string) => {
        mockSelect(columns);
        return { order: async () => mockRows(), eq: () => ({ maybeSingle: async () => mockRows() }) };
      },
    }),
    rpc: () => ({ single: async () => mockCreated() }),
  }),
}));

beforeEach(() => jest.clearAllMocks());

it("fetchTournaments should carry each tournament's teams", async () => {
  mockRows.mockReturnValue({
    data: [{ id: 'tr1', name: 'Fall Classic', start_date: '2026-10-30', end_date: '2026-11-01', status: 'active', tournament_teams: [{ team_id: 't1' }] }],
    error: null,
  });
  expect(await fetchTournaments()).toEqual([
    { id: 'tr1', name: 'Fall Classic', startDate: '2026-10-30', endDate: '2026-11-01', status: 'active', teamIds: ['t1'] },
  ]);
  expect(mockSelect.mock.calls[0][0]).toContain('tournament_teams(team_id)');
});

it("fetchAdminTournaments should read the server's list, already filtered by plan", async () => {
  const tournaments = [{ id: 'tr1', name: 'Fall Classic', startDate: '2026-10-30', endDate: '2026-11-01', status: 'active', teamIds: ['t1'] }];
  const get = jest.fn().mockResolvedValue({ tournaments });
  expect(await fetchAdminTournaments({ get } as unknown as ApiClient)).toEqual(tournaments);
  expect(get).toHaveBeenCalledWith('/tournaments', expect.anything());
  expect(mockSelect).not.toHaveBeenCalled();
});

it('fetchIsPlatformAdmin should read the flag of the signed-in user', async () => {
  mockRows.mockReturnValue({ data: { is_platform_admin: true }, error: null });
  expect(await fetchIsPlatformAdmin('u1')).toBe(true);
  mockRows.mockReturnValue({ data: null, error: null });
  expect(await fetchIsPlatformAdmin('u1')).toBe(false);
});

it("createTournament should pass the plan refusal through and hide other failures' detail", async () => {
  const message = "This team's plan doesn't include Tournaments.";
  mockCreated.mockReturnValue({ data: null, error: { code: 'P0001', hint: 'tournaments_not_in_plan', message } });
  await expect(createTournament({} as CreateTournamentInput)).rejects.toThrow(message);

  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  mockCreated.mockReturnValue({ data: null, error: { code: 'XX000', message: 'internal detail' } });
  await expect(createTournament({} as CreateTournamentInput)).rejects.toThrow('Tournament creation failed.');
  warn.mockRestore();
});
