const mockCookieSet = jest.fn();
const mockGetUser = jest.fn();
const mockGetTeams = jest.fn();
const mockGetSeats = jest.fn();
const mockGetOrganizations = jest.fn();
/** Rows the fake service-role client returns per table for `.eq('id', …).maybeSingle()`. */
let mockRows: Record<string, Record<string, unknown>> = {};
let mockTeamError: { message: string } | null = null;

jest.mock('next/headers', () => ({ cookies: () => ({ set: mockCookieSet }) }));
jest.mock('@/lib/supabase/server', () => ({
  createServerClient: () => ({ auth: { getUser: mockGetUser } }),
}));
jest.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from: (table: string) => ({
      select: () => ({
        eq: (_column: string, value: string) => ({
          maybeSingle: () =>
            Promise.resolve(
              table === 'teams' && mockTeamError
                ? { data: null, error: mockTeamError }
                : { data: mockRows[table]?.[value] ?? null, error: null },
            ),
        }),
      }),
    }),
  }),
}));
jest.mock('@baseball/database', () => ({
  getTeamsForUser: (...args: unknown[]) => mockGetTeams(...args),
  getLeagueSeatsForUser: (...args: unknown[]) => mockGetSeats(...args),
  getOrganizationsForUser: (...args: unknown[]) => mockGetOrganizations(...args),
}));

import { switchWorkspaceAction } from '../switch-workspace-action';

const USER = { id: 'user-1' };
const OTHER_TEAM = '11111111-2222-4333-8444-555555555555';

beforeEach(() => {
  jest.clearAllMocks();
  mockRows = {};
  mockTeamError = null;
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key';
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://localhost';
  mockGetUser.mockResolvedValue({ data: { user: USER } });
  mockGetTeams.mockResolvedValue([
    { role: 'head_coach', teams: { id: 'T1', name: 'Lions' } },
    { role: 'parent', teams: null },
  ]);
  mockGetSeats.mockResolvedValue([{ id: 'L1', name: 'Valley League', role: 'league_admin' }]);
  mockGetOrganizations.mockResolvedValue([
    {
      id: 'O1',
      name: 'Boise Mens Baseball',
      slug: 'boise-mens',
      logo_url: null,
      auto_created: false,
    },
  ]);
});

describe('switchWorkspaceAction', () => {
  it('should refuse a signed-out user and set no cookie', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null } });
    await expect(switchWorkspaceAction({ kind: 'team', id: 'T1' })).resolves.toEqual({ ok: false });
    expect(mockCookieSet).not.toHaveBeenCalled();
  });

  it('should refuse a team the user is not on and set no cookie', async () => {
    await expect(switchWorkspaceAction({ kind: 'team', id: 'T9' })).resolves.toEqual({ ok: false });
    expect(mockCookieSet).not.toHaveBeenCalled();
  });

  it('should refuse a league the user holds no seat in and set no cookie', async () => {
    await expect(switchWorkspaceAction({ kind: 'league', id: 'L9' })).resolves.toEqual({
      ok: false,
    });
    expect(mockCookieSet).not.toHaveBeenCalled();
  });

  it('should refuse an organization the user does not admin and set no cookie', async () => {
    await expect(switchWorkspaceAction({ kind: 'organization', id: 'O9' })).resolves.toEqual({
      ok: false,
    });
    expect(mockCookieSet).not.toHaveBeenCalled();
  });

  it('should refuse an unknown kind and set no cookie', async () => {
    await expect(switchWorkspaceAction({ kind: 'bogus' as 'team', id: 'T1' })).resolves.toEqual({
      ok: false,
    });
    expect(mockCookieSet).not.toHaveBeenCalled();
  });

  it('should set active-workspace and active-league-id for a held league', async () => {
    await expect(switchWorkspaceAction({ kind: 'league', id: 'L1' })).resolves.toEqual({
      ok: true,
    });
    expect(mockCookieSet).toHaveBeenCalledWith(
      'active-workspace',
      'league',
      expect.objectContaining({ httpOnly: true, path: '/' }),
    );
    expect(mockCookieSet).toHaveBeenCalledWith(
      'active-league-id',
      'L1',
      expect.objectContaining({ httpOnly: true, path: '/' }),
    );
    expect(mockCookieSet).toHaveBeenCalledTimes(2);
  });

  it('should set active-team-id for a held team', async () => {
    await expect(switchWorkspaceAction({ kind: 'team', id: 'T1' })).resolves.toEqual({ ok: true });
    expect(mockCookieSet).toHaveBeenCalledWith(
      'active-workspace',
      'team',
      expect.objectContaining({ httpOnly: true }),
    );
    expect(mockCookieSet).toHaveBeenCalledWith('active-team-id', 'T1', {
      path: '/',
      httpOnly: false,
      sameSite: 'lax',
      maxAge: 60 * 60 * 24 * 30,
    });
    expect(mockCookieSet).toHaveBeenCalledTimes(2);
  });

  it('should return the slug for a held organization', async () => {
    await expect(switchWorkspaceAction({ kind: 'organization', id: 'O1' })).resolves.toEqual({
      ok: true,
      slug: 'boise-mens',
    });
    expect(mockCookieSet).toHaveBeenCalledWith(
      'active-workspace',
      'organization:boise-mens',
      expect.objectContaining({ httpOnly: true, maxAge: 60 * 60 * 24 * 365 }),
    );
    expect(mockCookieSet).toHaveBeenCalledTimes(1);
  });

  describe('for a platform admin', () => {
    beforeEach(() => {
      mockRows.user_profiles = { 'user-1': { is_platform_admin: true } };
    });

    it('should switch to an existing team they are not on and set active-team-id', async () => {
      mockRows.teams = { [OTHER_TEAM]: { id: OTHER_TEAM } };
      await expect(switchWorkspaceAction({ kind: 'team', id: OTHER_TEAM })).resolves.toEqual({
        ok: true,
      });
      expect(mockCookieSet).toHaveBeenCalledWith('active-workspace', 'team', expect.anything());
      expect(mockCookieSet).toHaveBeenCalledWith(
        'active-team-id',
        OTHER_TEAM,
        expect.objectContaining({ path: '/' }),
      );
    });

    it('should refuse a team id that does not exist and set no cookie', async () => {
      await expect(switchWorkspaceAction({ kind: 'team', id: OTHER_TEAM })).resolves.toEqual({
        ok: false,
      });
      expect(mockCookieSet).not.toHaveBeenCalled();
    });

    it('should refuse a team id that is not a UUID and set no cookie', async () => {
      await expect(switchWorkspaceAction({ kind: 'team', id: 'T9' })).resolves.toEqual({
        ok: false,
      });
      expect(mockCookieSet).not.toHaveBeenCalled();
    });

    it('should throw and set no cookie when the team lookup fails', async () => {
      mockTeamError = { message: 'boom' };
      const spy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
      await expect(switchWorkspaceAction({ kind: 'team', id: OTHER_TEAM })).rejects.toThrow(
        'team lookup failed',
      );
      expect(mockCookieSet).not.toHaveBeenCalled();
      spy.mockRestore();
    });
  });

  it('should refuse an existing team they are not on for a user who is not a platform admin', async () => {
    mockRows.teams = { [OTHER_TEAM]: { id: OTHER_TEAM } };
    await expect(switchWorkspaceAction({ kind: 'team', id: OTHER_TEAM })).resolves.toEqual({
      ok: false,
    });
    expect(mockCookieSet).not.toHaveBeenCalled();
  });
});
