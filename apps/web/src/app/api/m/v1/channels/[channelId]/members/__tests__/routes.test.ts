import { NextResponse } from 'next/server';
import { GET as listRoute, POST as addRoute } from '../route';
import { DELETE as removeRoute } from '../[userId]/route';
import { PATCH as updateRoute } from '../../route';
import { GET as candidatesRoute } from '../../../../teams/[teamId]/channel-candidates/route';

const mockRequireApiUser = jest.fn();
const mockServices = {
  loadChannelMembers: jest.fn(),
  addChannelMembers: jest.fn(),
  removeChannelMember: jest.fn(),
  updateChannel: jest.fn(),
  listChannelCandidates: jest.fn(),
};
jest.mock('@/lib/api/bearer-auth', () => ({
  ...jest.requireActual('@/lib/api/bearer-auth'),
  requireApiUser: (req: Request) => mockRequireApiUser(req),
}));
jest.mock('@/lib/services/messaging/team-messaging', () => ({}));
jest.mock('@/lib/services/messaging/channel-members', () => ({
  loadChannelMembers: (...args: unknown[]) => mockServices.loadChannelMembers(...args),
  addChannelMembers: (...args: unknown[]) => mockServices.addChannelMembers(...args),
  removeChannelMember: (...args: unknown[]) => mockServices.removeChannelMember(...args),
  updateChannel: (...args: unknown[]) => mockServices.updateChannel(...args),
  listChannelCandidates: (...args: unknown[]) => mockServices.listChannelCandidates(...args),
}));

const DB = { name: 'db' };
const request = (method = 'GET', body?: unknown) =>
  new Request('https://example.com/api/m/v1/channels/c1/members', {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const channel = { params: { channelId: 'c1' } };
const person = { params: { channelId: 'c1', userId: 'u2' } };

const routes: [string, keyof typeof mockServices, () => Promise<Response>, unknown, number][] = [
  ['list', 'loadChannelMembers', () => listRoute(request(), channel), { channelId: 'c1' }, 200],
  ['add', 'addChannelMembers', () => addRoute(request('POST', { userIds: ['u2'], channelId: 'other' }), channel), { channelId: 'c1', userIds: ['u2'] }, 201],
  ['remove', 'removeChannelMember', () => removeRoute(request('DELETE'), person), { channelId: 'c1', userId: 'u2' }, 200],
  ['update', 'updateChannel', () => updateRoute(request('PATCH', { name: 'Arms', channelId: 'other' }), channel), { channelId: 'c1', name: 'Arms' }, 200],
  ['candidates', 'listChannelCandidates', () => candidatesRoute(request(), { params: { teamId: 't1' } }), { teamId: 't1' }, 200],
];

beforeEach(() => {
  jest.clearAllMocks();
  mockRequireApiUser.mockResolvedValue({ user: { id: 'u1' }, db: DB });
  for (const service of Object.values(mockServices)) service.mockResolvedValue({ ok: true, data: { done: true } });
});

describe.each(routes)('%s route', (_name, service, call, input, status) => {
  it('should call the service for the signed-in user with the ids in the path', async () => {
    const res = await call();
    expect(res.status).toBe(status);
    expect(await res.json()).toEqual({ done: true });
    expect(mockServices[service]).toHaveBeenCalledWith(DB, 'u1', input);
  });

  it('should refuse a request with no valid token before reading anything', async () => {
    mockRequireApiUser.mockResolvedValue({ response: NextResponse.json({ error: 'no' }, { status: 401 }) });
    expect((await call()).status).toBe(401);
    expect(mockServices[service]).not.toHaveBeenCalled();
  });

  it.each([['forbidden', 403], ['not_found', 404], ['conflict', 409]])('should answer %s with %i', async (code, expected) => {
    mockServices[service].mockResolvedValue({ ok: false, code, error: 'Why' });
    const res = await call();
    expect(res.status).toBe(expected);
    expect(await res.json()).toEqual({ error: 'Why', code });
  });
});
