import {
  createPersonalGoal,
  deletePersonalGoal,
  listPersonalGoals,
  setPersonalGoalsHidden,
  updatePersonalGoal,
} from '../personal-goals';
import { STALE_EDIT_MESSAGE } from '../messages';
import { fakeDb, type FakeResult, type FakeResultFor } from '../../__tests__/fake-db';

const mockCanAct = jest.fn();
jest.mock('../authorize', () => ({
  canActForPlayerLogin: (...args: unknown[]) => mockCanAct(...args),
}));
const mockReportError = jest.fn();
jest.mock('@/lib/errors/report-error', () => ({
  reportError: (...args: unknown[]) => mockReportError(...args),
}));

const LOGIN = '11111111-1111-4111-8111-111111111111';
const ACTOR = '22222222-2222-4222-8222-222222222222';
const GOAL = '33333333-3333-4333-8333-333333333333';
const TEAM_A = '44444444-4444-4444-8444-444444444444';
const TEAM_B = '55555555-5555-4555-8555-555555555555';
const UPDATED = '2026-12-01T10:00:00+00:00';

const asPlayer = () => mockCanAct.mockResolvedValue({ allowed: true, isPlayer: true });
const asParent = () => mockCanAct.mockResolvedValue({ allowed: true, isPlayer: false });
const asOutsider = () => mockCanAct.mockResolvedValue({ allowed: false, isPlayer: false });

const goalRow = (overrides: Record<string, unknown> = {}) => ({
  id: GOAL,
  user_id: LOGIN,
  title: 'Run a 7.0 sixty',
  details: null,
  target_date: null,
  status: 'active',
  sort_order: 0,
  created_at: '2026-12-01T09:00:00+00:00',
  updated_at: UPDATED,
  ...overrides,
});

function setup(results: Record<string, FakeResult | FakeResult[] | FakeResultFor> = {}) {
  return fakeDb({
    'player_personal_goals.select': { data: [] },
    'player_personal_goals.insert': { data: { id: GOAL } },
    'player_personal_goals.update': { data: { id: GOAL } },
    'player_personal_goals.delete': { data: null },
    'players.select': { data: [{ id: 'p1' }] },
    'player_team_memberships.select': { data: [{ team_id: TEAM_A }] },
    'teams.select': { data: [{ id: TEAM_A, name: 'Varsity' }] },
    'player_personal_goal_hidden_teams.select': { data: [] },
    'player_personal_goal_hidden_teams.insert': { data: null },
    'player_personal_goal_hidden_teams.upsert': { data: null },
    'player_personal_goal_hidden_teams.delete': { data: null },
    ...results,
  });
}

beforeEach(() => {
  mockCanAct.mockReset();
  mockReportError.mockReset();
});

const createInput = { playerUserId: LOGIN, title: 'Run a 7.0 sixty' };
const updateInput = { playerUserId: LOGIN, goalId: GOAL, expectedUpdatedAt: UPDATED };

describe('listPersonalGoals', () => {
  it('answers not_found when the actor may not act for the login', async () => {
    asOutsider();
    const { db } = setup();
    const result = await listPersonalGoals(db, ACTOR, { playerUserId: LOGIN });
    expect(result).toMatchObject({ ok: false, code: 'not_found' });
  });

  it('lists goals, teams and canHide for the player', async () => {
    asPlayer();
    const { db } = setup({ 'player_personal_goals.select': { data: [goalRow()] } });
    const result = await listPersonalGoals(db, LOGIN, { playerUserId: LOGIN });
    expect(result).toEqual({
      ok: true,
      data: {
        goals: [{ id: GOAL, title: 'Run a 7.0 sixty', details: null, targetDate: null, status: 'active', updatedAt: UPDATED, canEdit: true }],
        teams: [{ teamId: TEAM_A, teamName: 'Varsity', hidden: false }],
        canHide: true,
      },
    });
  });

  it('gives a parent no hide switch', async () => {
    asParent();
    const { db } = setup();
    const result = await listPersonalGoals(db, ACTOR, { playerUserId: LOGIN });
    expect(result).toMatchObject({ ok: true, data: { canHide: false } });
  });

  it('hides from team A only: A hidden, B shown', async () => {
    asPlayer();
    const { db } = setup({
      'player_team_memberships.select': { data: [{ team_id: TEAM_A }, { team_id: TEAM_B }] },
      'teams.select': { data: [{ id: TEAM_A, name: 'Varsity' }, { id: TEAM_B, name: 'Travel' }] },
      'player_personal_goal_hidden_teams.select': { data: [{ team_id: TEAM_A }] },
    });
    const result = await listPersonalGoals(db, LOGIN, { playerUserId: LOGIN });
    expect(result).toMatchObject({
      ok: true,
      data: {
        teams: [
          { teamId: TEAM_B, teamName: 'Travel', hidden: false },
          { teamId: TEAM_A, teamName: 'Varsity', hidden: true },
        ],
      },
    });
  });

  it('counts only active players of the login with active memberships', async () => {
    asPlayer();
    const { db, calls } = setup();
    await listPersonalGoals(db, LOGIN, { playerUserId: LOGIN });
    expect(calls.find((c) => c.table === 'players')?.filters).toMatchObject({ user_id: LOGIN, is_active: true });
    expect(calls.find((c) => c.table === 'player_team_memberships')?.filters).toMatchObject({ is_active: true });
  });
});

describe('createPersonalGoal', () => {
  it.each([
    ['the player', asPlayer],
    ['an active parent', asParent],
  ])('lets %s create a goal', async (_name, as) => {
    as();
    const { db, calls } = setup();
    const result = await createPersonalGoal(db, ACTOR, createInput);
    expect(result).toEqual({ ok: true, data: { goalId: GOAL } });
    expect(calls.find((c) => c.op === 'insert')?.payload).toMatchObject({ user_id: LOGIN, title: 'Run a 7.0 sixty', created_by: ACTOR });
  });

  it('refuses a removed parent or a coach', async () => {
    asOutsider();
    const { db, calls } = setup();
    const result = await createPersonalGoal(db, ACTOR, createInput);
    expect(result).toMatchObject({ ok: false, code: 'forbidden' });
    expect(calls.some((c) => c.op === 'insert')).toBe(false);
  });

  it('refuses the 31st goal with conflict', async () => {
    asPlayer();
    const rows = Array.from({ length: 30 }, (_, i) => ({ sort_order: i }));
    const { db, calls } = setup({ 'player_personal_goals.select': { data: rows } });
    const result = await createPersonalGoal(db, LOGIN, createInput);
    expect(result).toMatchObject({ ok: false, code: 'conflict' });
    expect(calls.some((c) => c.op === 'insert')).toBe(false);
  });

  it('puts the new goal after the last one', async () => {
    asPlayer();
    const { db, calls } = setup({ 'player_personal_goals.select': { data: [{ sort_order: 4 }] } });
    await createPersonalGoal(db, LOGIN, createInput);
    expect(calls.find((c) => c.op === 'insert')?.payload).toMatchObject({ sort_order: 5 });
  });

  it('reports a database failure as failed', async () => {
    asPlayer();
    const { db } = setup({ 'player_personal_goals.insert': { error: new Error('boom') } });
    const result = await createPersonalGoal(db, LOGIN, createInput);
    expect(result).toMatchObject({ ok: false, code: 'failed' });
    expect(mockReportError).toHaveBeenCalledWith('player-development.write', expect.anything(), expect.anything());
  });
});

describe('updatePersonalGoal', () => {
  it('lets an active parent edit and guards on updated_at', async () => {
    asParent();
    const { db, calls } = setup({ 'player_personal_goals.select': { data: goalRow() } });
    const result = await updatePersonalGoal(db, ACTOR, { ...updateInput, title: 'New', status: 'achieved' });
    expect(result).toEqual({ ok: true, data: { goalId: GOAL } });
    const update = calls.find((c) => c.op === 'update');
    expect(update?.payload).toEqual({ title: 'New', status: 'achieved' });
    expect(update?.filters).toMatchObject({ id: GOAL, user_id: LOGIN, updated_at: UPDATED });
  });

  it('refuses a stale expectedUpdatedAt with conflict', async () => {
    asPlayer();
    const { db, calls } = setup({ 'player_personal_goals.select': { data: goalRow({ updated_at: '2026-12-02T10:00:00+00:00' }) } });
    const result = await updatePersonalGoal(db, LOGIN, { ...updateInput, title: 'New' });
    expect(result).toEqual({ ok: false, code: 'conflict', error: STALE_EDIT_MESSAGE });
    expect(calls.some((c) => c.op === 'update')).toBe(false);
  });

  it('answers conflict when the guarded update matches no row', async () => {
    asPlayer();
    const { db } = setup({
      'player_personal_goals.select': { data: goalRow() },
      'player_personal_goals.update': { data: null },
    });
    const result = await updatePersonalGoal(db, LOGIN, { ...updateInput, title: 'New' });
    expect(result).toMatchObject({ ok: false, code: 'conflict', error: STALE_EDIT_MESSAGE });
  });

  it('refuses a removed parent', async () => {
    asOutsider();
    const { db } = setup({ 'player_personal_goals.select': { data: goalRow() } });
    const result = await updatePersonalGoal(db, ACTOR, { ...updateInput, title: 'New' });
    expect(result).toMatchObject({ ok: false, code: 'forbidden' });
  });

  it('answers not_found for a goal that belongs to another login', async () => {
    asPlayer();
    const { db, calls } = setup({ 'player_personal_goals.select': { data: null } });
    const result = await updatePersonalGoal(db, LOGIN, { ...updateInput, title: 'New' });
    expect(result).toMatchObject({ ok: false, code: 'not_found' });
    expect(calls.find((c) => c.table === 'player_personal_goals')?.filters).toMatchObject({ id: GOAL, user_id: LOGIN });
  });

  it('clears the target date with null', async () => {
    asPlayer();
    const { db, calls } = setup({ 'player_personal_goals.select': { data: goalRow({ target_date: '2027-05-01' }) } });
    await updatePersonalGoal(db, LOGIN, { ...updateInput, targetDate: null });
    expect(calls.find((c) => c.op === 'update')?.payload).toEqual({ target_date: null });
  });
});

describe('deletePersonalGoal', () => {
  it('lets the player delete a goal of their login', async () => {
    asPlayer();
    const { db, calls } = setup({ 'player_personal_goals.select': { data: goalRow() } });
    const result = await deletePersonalGoal(db, LOGIN, { playerUserId: LOGIN, goalId: GOAL });
    expect(result).toEqual({ ok: true, data: { goalId: GOAL } });
    expect(calls.find((c) => c.op === 'delete')?.filters).toMatchObject({ id: GOAL, user_id: LOGIN });
  });

  it('refuses a removed parent', async () => {
    asOutsider();
    const { db, calls } = setup({ 'player_personal_goals.select': { data: goalRow() } });
    const result = await deletePersonalGoal(db, ACTOR, { playerUserId: LOGIN, goalId: GOAL });
    expect(result).toMatchObject({ ok: false, code: 'forbidden' });
    expect(calls.some((c) => c.op === 'delete')).toBe(false);
  });

  it('answers not_found for a missing goal', async () => {
    asParent();
    const { db } = setup({ 'player_personal_goals.select': { data: null } });
    const result = await deletePersonalGoal(db, ACTOR, { playerUserId: LOGIN, goalId: GOAL });
    expect(result).toMatchObject({ ok: false, code: 'not_found' });
  });
});

describe('setPersonalGoalsHidden', () => {
  const hideInput = { playerUserId: LOGIN, teamId: TEAM_A, hidden: true };

  it('refuses a parent', async () => {
    asParent();
    const { db, calls } = setup();
    const result = await setPersonalGoalsHidden(db, ACTOR, hideInput);
    expect(result).toMatchObject({ ok: false, code: 'forbidden' });
    expect(calls.some((c) => c.table === 'player_personal_goal_hidden_teams')).toBe(false);
  });

  it('refuses an outsider', async () => {
    asOutsider();
    const { db } = setup();
    expect(await setPersonalGoalsHidden(db, ACTOR, hideInput)).toMatchObject({ ok: false, code: 'forbidden' });
  });

  it('answers not_found for a team the player is not on', async () => {
    asPlayer();
    const { db, calls } = setup({
      'player_team_memberships.select': { data: [{ team_id: TEAM_B }] },
      'teams.select': { data: [{ id: TEAM_B, name: 'Travel' }] },
    });
    const result = await setPersonalGoalsHidden(db, LOGIN, hideInput);
    expect(result).toMatchObject({ ok: false, code: 'not_found' });
    expect(calls.some((c) => c.table === 'player_personal_goal_hidden_teams')).toBe(false);
  });

  it('hides by writing the row, idempotently', async () => {
    asPlayer();
    const { db, calls } = setup();
    const result = await setPersonalGoalsHidden(db, LOGIN, hideInput);
    expect(result).toEqual({ ok: true, data: { teamId: TEAM_A, hidden: true } });
    const write = calls.find((c) => c.table === 'player_personal_goal_hidden_teams');
    expect(write?.op).toBe('upsert');
    expect(write?.payload).toEqual({ user_id: LOGIN, team_id: TEAM_A });
  });

  it('shows by deleting the row', async () => {
    asPlayer();
    const { db, calls } = setup();
    const result = await setPersonalGoalsHidden(db, LOGIN, { ...hideInput, hidden: false });
    expect(result).toEqual({ ok: true, data: { teamId: TEAM_A, hidden: false } });
    const write = calls.find((c) => c.table === 'player_personal_goal_hidden_teams');
    expect(write?.op).toBe('delete');
    expect(write?.filters).toMatchObject({ user_id: LOGIN, team_id: TEAM_A });
  });
});
