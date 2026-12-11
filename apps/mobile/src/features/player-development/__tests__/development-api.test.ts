import {
  createNote,
  createPersonalGoal,
  createSeasonGoal,
  deleteNote,
  deletePersonalGoal,
  deleteSeasonGoal,
  fetchDevelopment,
  fetchDevelopmentPlayers,
  fetchNotesPage,
  fetchPersonalGoals,
  moveSeasonGoal,
  setPersonalGoalsHidden,
  updateNote,
  updatePersonalGoal,
  updateSeasonGoal,
} from '../development-api';
import { developmentPlayersResponseSchema, personalGoalsListResponseSchema } from '@baseball/shared';
import type { ApiClient } from '../../../lib/api-client';

jest.mock('../../../lib/supabase', () => ({ getSupabaseClient: jest.fn() }));

const client = {
  get: jest.fn(),
  post: jest.fn(),
  patch: jest.fn(),
  put: jest.fn(),
  delete: jest.fn(),
} as unknown as ApiClient & Record<'get' | 'post' | 'patch' | 'put' | 'delete', jest.Mock>;

const base = '/teams/t1/players/p1';

beforeEach(() => jest.clearAllMocks());

describe('development-api reads', () => {
  it('should read the development view, with the season when given', async () => {
    await fetchDevelopment('t1', 'p1', undefined, client);
    await fetchDevelopment('t1', 'p1', 's 2', client);
    expect(client.get.mock.calls[0][0]).toBe(`${base}/development`);
    expect(client.get.mock.calls[1][0]).toBe(`${base}/development?seasonId=s%202`);
  });

  it('should read a notes page with its section and cursor', async () => {
    await fetchNotesPage('t1', 'p1', 'coach', undefined, client);
    await fetchNotesPage('t1', 'p1', 'shared', '2027-01-01T00:00:00Z|n1', client);
    expect(client.get.mock.calls[0][0]).toBe(`${base}/notes?section=coach`);
    expect(client.get.mock.calls[1][0]).toBe(`${base}/notes?section=shared&cursor=2027-01-01T00%3A00%3A00Z%7Cn1`);
  });

  it('should read personal goals and the players a login can open', async () => {
    client.get.mockResolvedValueOnce({}).mockResolvedValueOnce({ players: [], personalGoalsOnly: [] });
    await fetchPersonalGoals('u1', client);
    expect(await fetchDevelopmentPlayers(client)).toEqual({ players: [], personalGoalsOnly: [] });
    expect(client.get.mock.calls[0][0]).toBe('/players/u1/personal-goals');
    expect(client.get.mock.calls[1][0]).toBe('/me/development-players');
  });

  it('should treat a web deploy without personalGoalsOnly as offering none', async () => {
    client.get.mockResolvedValueOnce({ players: [] });
    expect(await fetchDevelopmentPlayers(client)).toEqual({ players: [], personalGoalsOnly: [] });
  });

  it('should parse the personal goals list the route sends', () => {
    const body = {
      goals: [
        {
          id: '00000000-0000-4000-8000-000000000001', title: 'Read', details: null, targetDate: null,
          status: 'active', updatedAt: '2027-03-01T15:00:00.000Z', canEdit: true,
        },
      ],
      teams: [{ teamId: '00000000-0000-4000-8000-000000000002', teamName: 'Varsity', hidden: false }],
      canHide: true,
    };
    expect(personalGoalsListResponseSchema.parse(body)).toEqual(body);
  });

  it('should let an app that predates personalGoalsOnly still parse the new response', () => {
    // An older app's schema had only `players`; zod strips the unknown key instead of failing.
    const olderSchema = developmentPlayersResponseSchema.omit({ personalGoalsOnly: true });
    const body = {
      players: [],
      personalGoalsOnly: [{ userId: '00000000-0000-4000-8000-000000000003', firstName: 'Amy', lastName: 'Kid', relation: 'child' }],
    };
    expect(olderSchema.parse(body)).toEqual({ players: [] });
  });
});

describe('development-api season goals', () => {
  it('should create, update, delete and move a season goal', async () => {
    const goal = { seasonId: 's1', title: 'Hit .300', details: null, category: 'hitting' as const, metric: 'avg' as const, targetValue: 0.3 };
    await createSeasonGoal('t1', 'p1', goal, client);
    await updateSeasonGoal('t1', 'p1', 'g1', { expectedUpdatedAt: 'u', status: 'achieved' }, client);
    await deleteSeasonGoal('t1', 'p1', 'g1', client);
    await moveSeasonGoal('t1', 'p1', 'g1', 'up', client);

    expect(client.post.mock.calls[0].slice(0, 2)).toEqual([`${base}/season-goals`, goal]);
    expect(client.patch.mock.calls[0].slice(0, 2)).toEqual([`${base}/season-goals/g1`, { expectedUpdatedAt: 'u', status: 'achieved' }]);
    expect(client.delete.mock.calls[0][0]).toBe(`${base}/season-goals/g1`);
    expect(client.post.mock.calls[1].slice(0, 2)).toEqual([`${base}/season-goals/g1/move`, { direction: 'up' }]);
  });
});

describe('development-api notes', () => {
  it('should create, update and delete a note', async () => {
    await createNote('t1', 'p1', { section: 'shared', body: 'Good\nwork', seasonGoalId: 'g1' }, client);
    await updateNote('t1', 'p1', 'n1', { expectedUpdatedAt: 'u', body: 'x' }, client);
    await deleteNote('t1', 'p1', 'n1', client);

    expect(client.post.mock.calls[0].slice(0, 2)).toEqual([`${base}/notes`, { section: 'shared', body: 'Good\nwork', seasonGoalId: 'g1' }]);
    expect(client.patch.mock.calls[0].slice(0, 2)).toEqual([`${base}/notes/n1`, { expectedUpdatedAt: 'u', body: 'x' }]);
    expect(client.delete.mock.calls[0][0]).toBe(`${base}/notes/n1`);
  });
});

describe('development-api personal goals', () => {
  it('should create, update, delete and hide personal goals', async () => {
    await createPersonalGoal('u1', { title: 'Read', targetDate: '2027-05-01' }, client);
    await updatePersonalGoal('u1', 'g1', { expectedUpdatedAt: 'u', status: 'dropped' }, client);
    await deletePersonalGoal('u1', 'g1', client);
    await setPersonalGoalsHidden('u1', 't1', true, client);

    expect(client.post.mock.calls[0].slice(0, 2)).toEqual(['/players/u1/personal-goals', { title: 'Read', targetDate: '2027-05-01' }]);
    expect(client.patch.mock.calls[0].slice(0, 2)).toEqual(['/players/u1/personal-goals/g1', { expectedUpdatedAt: 'u', status: 'dropped' }]);
    expect(client.delete.mock.calls[0][0]).toBe('/players/u1/personal-goals/g1');
    expect(client.put.mock.calls[0].slice(0, 2)).toEqual(['/players/u1/personal-goals/hidden-teams/t1', { hidden: true }]);
  });
});
