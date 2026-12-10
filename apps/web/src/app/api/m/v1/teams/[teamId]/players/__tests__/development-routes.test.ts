import { NextResponse } from 'next/server';
import { GET as developmentRoute } from '../[playerId]/development/route';
import { POST as createGoalRoute } from '../[playerId]/season-goals/route';
import { PATCH as updateGoalRoute, DELETE as deleteGoalRoute } from '../[playerId]/season-goals/[goalId]/route';
import { POST as moveGoalRoute } from '../[playerId]/season-goals/[goalId]/move/route';
import { GET as listNotesRoute, POST as createNoteRoute } from '../[playerId]/notes/route';
import { PATCH as updateNoteRoute, DELETE as deleteNoteRoute } from '../[playerId]/notes/[noteId]/route';

const mockRequireApiUser = jest.fn();
const mockServices = {
  loadPlayerDevelopment: jest.fn(),
  createSeasonGoal: jest.fn(),
  updateSeasonGoal: jest.fn(),
  deleteSeasonGoal: jest.fn(),
  moveSeasonGoal: jest.fn(),
  listPlayerNotes: jest.fn(),
  createPlayerNote: jest.fn(),
  updatePlayerNote: jest.fn(),
  deletePlayerNote: jest.fn(),
};
jest.mock('@/lib/api/bearer-auth', () => ({
  ...jest.requireActual('@/lib/api/bearer-auth'),
  requireApiUser: (req: Request) => mockRequireApiUser(req),
}));
jest.mock('@/lib/services/player-development/load-development', () => ({
  loadPlayerDevelopment: (...args: unknown[]) => mockServices.loadPlayerDevelopment(...args),
}));
jest.mock('@/lib/services/player-development/season-goals', () => ({
  createSeasonGoal: (...args: unknown[]) => mockServices.createSeasonGoal(...args),
  updateSeasonGoal: (...args: unknown[]) => mockServices.updateSeasonGoal(...args),
  deleteSeasonGoal: (...args: unknown[]) => mockServices.deleteSeasonGoal(...args),
  moveSeasonGoal: (...args: unknown[]) => mockServices.moveSeasonGoal(...args),
}));
jest.mock('@/lib/services/player-development/player-notes', () => ({
  listPlayerNotes: (...args: unknown[]) => mockServices.listPlayerNotes(...args),
  createPlayerNote: (...args: unknown[]) => mockServices.createPlayerNote(...args),
  updatePlayerNote: (...args: unknown[]) => mockServices.updatePlayerNote(...args),
  deletePlayerNote: (...args: unknown[]) => mockServices.deletePlayerNote(...args),
}));

const DB = { name: 'db' };
const request = (method = 'GET', body?: unknown, query = '') =>
  new Request(`https://example.com/api/m/v1/teams/t1/players/p1/x${query}`, {
    method,
    headers: { authorization: 'Bearer token', 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const player = { params: { teamId: 't1', playerId: 'p1' } };
const goal = { params: { ...player.params, goalId: 'g1' } };
const note = { params: { ...player.params, noteId: 'n1' } };

beforeEach(() => {
  jest.clearAllMocks();
  mockRequireApiUser.mockResolvedValue({ user: { id: 'u1' }, db: DB });
  for (const service of Object.values(mockServices)) service.mockResolvedValue({ ok: true, data: {} });
});

describe('player development routes', () => {
  it('should respond 401 without calling a service', async () => {
    mockRequireApiUser.mockResolvedValue({ response: NextResponse.json({ error: 'Not authenticated' }, { status: 401 }) });
    const responses = [
      await developmentRoute(request(), player),
      await createGoalRoute(request('POST', {}), player),
      await updateGoalRoute(request('PATCH', {}), goal),
      await deleteGoalRoute(request('DELETE'), goal),
      await moveGoalRoute(request('POST', {}), goal),
      await listNotesRoute(request(), player),
      await createNoteRoute(request('POST', {}), player),
      await updateNoteRoute(request('PATCH', {}), note),
      await deleteNoteRoute(request('DELETE'), note),
    ];
    for (const response of responses) expect(response.status).toBe(401);
    for (const service of Object.values(mockServices)) expect(service).not.toHaveBeenCalled();
  });

  it('should pass the path ids and the season query to the development load', async () => {
    await developmentRoute(request('GET', undefined, '?seasonId=s1'), player);
    expect(mockServices.loadPlayerDevelopment).toHaveBeenCalledWith(DB, 'u1', { teamId: 't1', playerId: 'p1', seasonId: 's1' });
    await developmentRoute(request(), player);
    expect(mockServices.loadPlayerDevelopment).toHaveBeenLastCalledWith(DB, 'u1', { teamId: 't1', playerId: 'p1' });
  });

  it('should let the path override the body on season goal writes', async () => {
    expect((await createGoalRoute(request('POST', { title: 'T', teamId: 'x', playerId: 'y' }), player)).status).toBe(201);
    expect(mockServices.createSeasonGoal).toHaveBeenCalledWith(DB, 'u1', { title: 'T', teamId: 't1', playerId: 'p1' });
    await updateGoalRoute(request('PATCH', { title: 'U', goalId: 'zz' }), goal);
    expect(mockServices.updateSeasonGoal).toHaveBeenCalledWith(DB, 'u1', { title: 'U', teamId: 't1', playerId: 'p1', goalId: 'g1' });
    await deleteGoalRoute(request('DELETE'), goal);
    expect(mockServices.deleteSeasonGoal).toHaveBeenCalledWith(DB, 'u1', { teamId: 't1', playerId: 'p1', goalId: 'g1' });
    await moveGoalRoute(request('POST', { direction: 'up' }), goal);
    expect(mockServices.moveSeasonGoal).toHaveBeenCalledWith(DB, 'u1', { direction: 'up', teamId: 't1', playerId: 'p1', goalId: 'g1' });
  });

  it('should pass section and cursor to the notes list and omit them when absent', async () => {
    await listNotesRoute(request('GET', undefined, '?section=coach&cursor=abc'), player);
    expect(mockServices.listPlayerNotes).toHaveBeenCalledWith(DB, 'u1', { teamId: 't1', playerId: 'p1', section: 'coach', cursor: 'abc' });
    await listNotesRoute(request('GET', undefined, '?section=shared'), player);
    expect(mockServices.listPlayerNotes).toHaveBeenLastCalledWith(DB, 'u1', { teamId: 't1', playerId: 'p1', section: 'shared' });
  });

  it('should let the path override the body on note writes', async () => {
    expect((await createNoteRoute(request('POST', { body: 'hi', teamId: 'x' }), player)).status).toBe(201);
    expect(mockServices.createPlayerNote).toHaveBeenCalledWith(DB, 'u1', { body: 'hi', teamId: 't1', playerId: 'p1' });
    await updateNoteRoute(request('PATCH', { body: 'yo', noteId: 'zz' }), note);
    expect(mockServices.updatePlayerNote).toHaveBeenCalledWith(DB, 'u1', { body: 'yo', teamId: 't1', playerId: 'p1', noteId: 'n1' });
    await deleteNoteRoute(request('DELETE'), note);
    expect(mockServices.deletePlayerNote).toHaveBeenCalledWith(DB, 'u1', { teamId: 't1', playerId: 'p1', noteId: 'n1' });
  });

  it('should map not_found to 404 on every route', async () => {
    for (const service of Object.values(mockServices)) service.mockResolvedValue({ ok: false, code: 'not_found', error: 'Not found.' });
    const responses = [
      await developmentRoute(request(), player),
      await createGoalRoute(request('POST', {}), player),
      await updateGoalRoute(request('PATCH', {}), goal),
      await deleteGoalRoute(request('DELETE'), goal),
      await moveGoalRoute(request('POST', {}), goal),
      await listNotesRoute(request(), player),
      await createNoteRoute(request('POST', {}), player),
      await updateNoteRoute(request('PATCH', {}), note),
      await deleteNoteRoute(request('DELETE'), note),
    ];
    for (const response of responses) expect(response.status).toBe(404);
  });
});
