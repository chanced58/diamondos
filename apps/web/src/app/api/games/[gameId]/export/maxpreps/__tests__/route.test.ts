import { NextRequest } from 'next/server';
import { GET as getSeason } from '@/app/api/teams/[teamId]/export/maxpreps/route';
import { GET as getGame } from '../route';

const mockGetUser = jest.fn();
const mockGame = jest.fn();
const mockSeason = jest.fn();
jest.mock('@/lib/supabase/server', () => ({ createServerClient: () => ({ auth: { getUser: () => mockGetUser() } }) }));
jest.mock('@/lib/roster/roster-entry-pages', () => ({ rosterServiceClient: () => 'service' }));
jest.mock('@/lib/services/games/maxpreps-export', () => ({
  buildMaxPrepsGameExport: (...args: unknown[]) => mockGame(...args),
  buildMaxPrepsSeasonExport: (...args: unknown[]) => mockSeason(...args),
}));

const request = (path = '') => new NextRequest(`https://example.com/api/x${path}`);
const game = () => getGame(request(), { params: { gameId: 'g1' } });

beforeEach(() => {
  jest.clearAllMocks();
  mockGetUser.mockResolvedValue({ data: { user: { id: 'coach' } } });
});

describe('MaxPreps export routes', () => {
  it('should refuse signed-out callers', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null } });
    expect((await game()).status).toBe(401);
    expect((await getSeason(request(), { params: { teamId: 't1' } })).status).toBe(401);
    expect(mockGame).not.toHaveBeenCalled();
  });

  it('should send the game file as a text download named import.txt', async () => {
    mockGame.mockResolvedValue({ ok: true, data: { filename: 'import.txt', text: 'Jersey|Hits\r\n7|2' } });
    const response = await game();
    expect(response.headers.get('Content-Disposition')).toBe('attachment; filename="import.txt"');
    expect(await response.text()).toBe('Jersey|Hits\r\n7|2');
    expect(mockGame).toHaveBeenCalledWith('service', 'coach', { gameId: 'g1' });
  });

  it('should answer a refusal with its message', async () => {
    mockGame.mockResolvedValue({ ok: false, code: 'forbidden', error: "This team's plan doesn't include MaxPreps export." });
    const response = await game();
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: "This team's plan doesn't include MaxPreps export." });
  });

  it('should pass the season along and send the ZIP', async () => {
    mockSeason.mockResolvedValue({ ok: true, data: { filename: 'maxpreps-spring.zip', content: new ArrayBuffer(2) } });
    const response = await getSeason(request('?seasonId=s1'), { params: { teamId: 't1' } });
    expect(response.headers.get('Content-Type')).toBe('application/zip');
    expect(mockSeason).toHaveBeenCalledWith('service', 'coach', { teamId: 't1', seasonId: 's1' });
  });
});
