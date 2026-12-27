import { NextResponse } from 'next/server';
import { GET, PATCH, POST } from '../[userId]/profile/route';
import { PUT } from '../[userId]/profile/visibility/route';
import { GET as careerRoute } from '../[userId]/career-stats/route';

const mockRequireApiUser = jest.fn();
const mockServices = {
  loadPlayerProfile: jest.fn(),
  createPlayerProfile: jest.fn(),
  updatePlayerProfile: jest.fn(),
  setPlayerProfileVisibility: jest.fn(),
  loadPlayerCareerStats: jest.fn(),
};
jest.mock('@/lib/api/bearer-auth', () => ({
  ...jest.requireActual('@/lib/api/bearer-auth'),
  requireApiUser: (req: Request) => mockRequireApiUser(req),
}));
jest.mock('@/lib/services/player-profile/player-profile', () => ({
  loadPlayerProfile: (...args: unknown[]) => mockServices.loadPlayerProfile(...args),
  createPlayerProfile: (...args: unknown[]) => mockServices.createPlayerProfile(...args),
  updatePlayerProfile: (...args: unknown[]) => mockServices.updatePlayerProfile(...args),
  setPlayerProfileVisibility: (...args: unknown[]) => mockServices.setPlayerProfileVisibility(...args),
  loadPlayerCareerStats: (...args: unknown[]) => mockServices.loadPlayerCareerStats(...args),
}));

const DB = { name: 'db' };
const login = { params: { userId: 'l1' } };
const request = (method = 'GET', body?: unknown) =>
  new Request('https://example.com/api/m/v1/players/l1/profile', {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
  });

beforeEach(() => {
  jest.clearAllMocks();
  mockRequireApiUser.mockResolvedValue({ user: { id: 'u1' }, db: DB });
  for (const service of Object.values(mockServices)) service.mockResolvedValue({ ok: true, data: {} });
});

describe('player profile routes', () => {
  it('should respond 401 without calling a service', async () => {
    mockRequireApiUser.mockResolvedValue({ response: NextResponse.json({ error: 'Not authenticated' }, { status: 401 }) });
    const responses = [
      await GET(request(), login),
      await POST(request('POST', {}), login),
      await PATCH(request('PATCH', {}), login),
      await PUT(request('PUT', {}), login),
      await careerRoute(request(), login),
    ];
    for (const response of responses) expect(response.status).toBe(401);
    for (const service of Object.values(mockServices)) expect(service).not.toHaveBeenCalled();
  });

  it('should let the path name the player, whatever the body says', async () => {
    await GET(request(), login);
    expect(mockServices.loadPlayerProfile).toHaveBeenCalledWith(DB, 'u1', { playerUserId: 'l1' });
    expect((await POST(request('POST', { handle: 'sam', playerUserId: 'x' }), login)).status).toBe(201);
    expect(mockServices.createPlayerProfile).toHaveBeenCalledWith(DB, 'u1', { handle: 'sam', playerUserId: 'l1' });
    await PATCH(request('PATCH', { bio: 'Hi', playerUserId: 'x' }), login);
    // No options: only the web form may create a missing profile by saving it.
    expect(mockServices.updatePlayerProfile).toHaveBeenCalledWith(DB, 'u1', { bio: 'Hi', playerUserId: 'l1' });
    await PUT(request('PUT', { isPublic: true, playerUserId: 'x' }), login);
    expect(mockServices.setPlayerProfileVisibility).toHaveBeenCalledWith(DB, 'u1', { isPublic: true, playerUserId: 'l1' });
    await careerRoute(request(), login);
    expect(mockServices.loadPlayerCareerStats).toHaveBeenCalledWith(DB, 'u1', { playerUserId: 'l1' });
  });

  it('should map a refusal to its status', async () => {
    mockServices.updatePlayerProfile.mockResolvedValue({ ok: false, code: 'conflict', error: 'changed' });
    expect((await PATCH(request('PATCH', {}), login)).status).toBe(409);
  });
});
