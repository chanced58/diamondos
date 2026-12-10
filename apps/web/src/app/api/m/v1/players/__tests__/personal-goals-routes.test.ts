import { NextResponse } from 'next/server';
import { GET as listRoute, POST as createRoute } from '../[userId]/personal-goals/route';
import { PATCH as updateRoute, DELETE as deleteRoute } from '../[userId]/personal-goals/[goalId]/route';
import { PUT as hiddenRoute } from '../[userId]/personal-goals/hidden-teams/[teamId]/route';
import { GET as developmentPlayersRoute } from '../../me/development-players/route';

const mockRequireApiUser = jest.fn();
const mockServices = {
  listPersonalGoals: jest.fn(),
  createPersonalGoal: jest.fn(),
  updatePersonalGoal: jest.fn(),
  deletePersonalGoal: jest.fn(),
  setPersonalGoalsHidden: jest.fn(),
  listDevelopmentPlayers: jest.fn(),
};
jest.mock('@/lib/api/bearer-auth', () => ({
  ...jest.requireActual('@/lib/api/bearer-auth'),
  requireApiUser: (req: Request) => mockRequireApiUser(req),
}));
jest.mock('@/lib/services/player-development/personal-goals', () => ({
  listPersonalGoals: (...args: unknown[]) => mockServices.listPersonalGoals(...args),
  createPersonalGoal: (...args: unknown[]) => mockServices.createPersonalGoal(...args),
  updatePersonalGoal: (...args: unknown[]) => mockServices.updatePersonalGoal(...args),
  deletePersonalGoal: (...args: unknown[]) => mockServices.deletePersonalGoal(...args),
  setPersonalGoalsHidden: (...args: unknown[]) => mockServices.setPersonalGoalsHidden(...args),
}));
jest.mock('@/lib/services/player-development/development-players', () => ({
  listDevelopmentPlayers: (...args: unknown[]) => mockServices.listDevelopmentPlayers(...args),
}));

const DB = { name: 'db' };
const request = (method = 'GET', body?: unknown) =>
  new Request('https://example.com/api/m/v1/players/l1/personal-goals', {
    method,
    headers: { authorization: 'Bearer token', 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const login = { params: { userId: 'l1' } };
const goal = { params: { userId: 'l1', goalId: 'g1' } };
const hidden = { params: { userId: 'l1', teamId: 't1' } };

beforeEach(() => {
  jest.clearAllMocks();
  mockRequireApiUser.mockResolvedValue({ user: { id: 'u1' }, db: DB });
  for (const service of Object.values(mockServices)) service.mockResolvedValue({ ok: true, data: {} });
});

describe('personal goals routes', () => {
  it('should respond 401 without calling a service', async () => {
    mockRequireApiUser.mockResolvedValue({ response: NextResponse.json({ error: 'Not authenticated' }, { status: 401 }) });
    const responses = [
      await listRoute(request(), login),
      await createRoute(request('POST', {}), login),
      await updateRoute(request('PATCH', {}), goal),
      await deleteRoute(request('DELETE'), goal),
      await hiddenRoute(request('PUT', { hidden: true }), hidden),
      await developmentPlayersRoute(request()),
    ];
    for (const response of responses) expect(response.status).toBe(401);
    for (const service of Object.values(mockServices)) expect(service).not.toHaveBeenCalled();
  });

  it('should let the path override the body', async () => {
    await listRoute(request(), login);
    expect(mockServices.listPersonalGoals).toHaveBeenCalledWith(DB, 'u1', { playerUserId: 'l1' });
    expect((await createRoute(request('POST', { title: 'T', playerUserId: 'x' }), login)).status).toBe(201);
    expect(mockServices.createPersonalGoal).toHaveBeenCalledWith(DB, 'u1', { title: 'T', playerUserId: 'l1' });
    await updateRoute(request('PATCH', { title: 'U', goalId: 'zz' }), goal);
    expect(mockServices.updatePersonalGoal).toHaveBeenCalledWith(DB, 'u1', { title: 'U', playerUserId: 'l1', goalId: 'g1' });
    await deleteRoute(request('DELETE'), goal);
    expect(mockServices.deletePersonalGoal).toHaveBeenCalledWith(DB, 'u1', { playerUserId: 'l1', goalId: 'g1' });
    await hiddenRoute(request('PUT', { hidden: true, teamId: 'x' }), hidden);
    expect(mockServices.setPersonalGoalsHidden).toHaveBeenCalledWith(DB, 'u1', { hidden: true, playerUserId: 'l1', teamId: 't1' });
  });

  it('should list the development players for the caller', async () => {
    await developmentPlayersRoute(request());
    expect(mockServices.listDevelopmentPlayers).toHaveBeenCalledWith(DB, 'u1');
  });

  it('should map not_found to 404', async () => {
    for (const service of Object.values(mockServices)) service.mockResolvedValue({ ok: false, code: 'not_found', error: 'Not found.' });
    const responses = [
      await listRoute(request(), login),
      await createRoute(request('POST', {}), login),
      await updateRoute(request('PATCH', {}), goal),
      await deleteRoute(request('DELETE'), goal),
      await hiddenRoute(request('PUT', {}), hidden),
    ];
    for (const response of responses) expect(response.status).toBe(404);
  });
});
