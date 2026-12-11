import { createSeasonGoal, deleteSeasonGoal, moveSeasonGoal, restoreSeasonGoal, updateSeasonGoal } from '../season-goals';
import { GOAL_UNDO_WINDOW_MS } from '@baseball/shared';
import { STALE_EDIT_MESSAGE } from '../messages';
import { fakeDb, type FakeCall, type FakeResult } from '../../__tests__/fake-db';

const mockLoadAccess = jest.fn();
jest.mock('../authorize', () => ({
  loadDevelopmentAccess: (...args: unknown[]) => mockLoadAccess(...args),
  developmentPlanRefusal: (...args: unknown[]) => mockPlanRefusal(...args),
}));
const mockPlanRefusal = jest.fn();
const mockReportError = jest.fn();
jest.mock('@/lib/errors/report-error', () => ({
  reportError: (...args: unknown[]) => mockReportError(...args),
}));

const TEAM = '11111111-1111-4111-8111-111111111111';
const PLAYER = '22222222-2222-4222-8222-222222222222';
const ACTOR = '33333333-3333-4333-8333-333333333333';
const SEASON = '44444444-4444-4444-8444-444444444444';
const GOAL = '55555555-5555-4555-8555-555555555555';
const OTHER = '66666666-6666-4666-8666-666666666666';
const UPDATED = '2026-12-01T10:00:00+00:00';

const access = (overrides: Record<string, unknown> = {}) => ({
  canView: true,
  isCoach: false,
  isPlayer: false,
  isParent: false,
  canDeleteAnyNote: false,
  playerUserId: null,
  rosterActive: true,
  personalGoalsHidden: false,
  actorName: 'Pat Kim',
  ...overrides,
});
const coach = () => access({ isCoach: true });
const player = () => access({ isPlayer: true });

const goalRow = (overrides: Record<string, unknown> = {}) => ({
  id: GOAL,
  team_id: TEAM,
  player_id: PLAYER,
  season_id: SEASON,
  title: 'Hit more',
  metric: null,
  target_value: null,
  created_by_role: 'coach',
  sort_order: 0,
  created_at: '2026-12-01T09:00:00+00:00',
  updated_at: UPDATED,
  ...overrides,
});

const createInput = { teamId: TEAM, playerId: PLAYER, seasonId: SEASON, title: 'Hit .400', category: 'hitting' };
const updateInput = { teamId: TEAM, playerId: PLAYER, goalId: GOAL, expectedUpdatedAt: UPDATED };
const baseKeys = { teamId: TEAM, playerId: PLAYER, goalId: GOAL };

function setup(results: Record<string, FakeResult | FakeResult[] | ((call: FakeCall) => FakeResult)> = {}) {
  return fakeDb({
    'seasons.select': { data: { id: SEASON } },
    'player_season_goals.select': { data: [] },
    'player_season_goals.insert': { data: { id: GOAL } },
    'player_season_goals.update': { data: { id: GOAL } },
    'player_season_goals.delete': { data: null },
    ...results,
  });
}
const updates = (calls: ReturnType<typeof fakeDb>['calls']) =>
  calls.filter((c) => c.table === 'player_season_goals' && c.op === 'update');

beforeEach(() => {
  mockLoadAccess.mockReset();
  mockReportError.mockReset();
  mockPlanRefusal.mockReset().mockResolvedValue(null);
});

describe('createSeasonGoal', () => {
  it('lets a coach create a goal stamped coach', async () => {
    mockLoadAccess.mockResolvedValue(coach());
    const { db, calls } = setup();
    const result = await createSeasonGoal(db, ACTOR, createInput);
    expect(result).toEqual({ ok: true, data: { goalId: GOAL } });
    const insert = calls.find((c) => c.op === 'insert');
    expect(insert?.payload).toMatchObject({ team_id: TEAM, player_id: PLAYER, season_id: SEASON, created_by: ACTOR, created_by_role: 'coach' });
  });

  it('lets the player create a goal stamped player', async () => {
    mockLoadAccess.mockResolvedValue(player());
    const { db, calls } = setup();
    const result = await createSeasonGoal(db, ACTOR, createInput);
    expect(result.ok).toBe(true);
    expect(calls.find((c) => c.op === 'insert')?.payload).toMatchObject({ created_by_role: 'player' });
  });

  it('refuses a parent and staff with forbidden', async () => {
    for (const who of [access({ isParent: true }), access()]) {
      mockLoadAccess.mockResolvedValue(who);
      const { db, calls } = setup();
      const result = await createSeasonGoal(db, ACTOR, createInput);
      expect(result).toMatchObject({ ok: false, code: 'forbidden' });
      expect(calls.some((c) => c.op === 'insert')).toBe(false);
    }
  });

  it('answers not_found when the player is not on the team', async () => {
    mockLoadAccess.mockResolvedValue(access({ canView: false }));
    const { db } = setup();
    expect(await createSeasonGoal(db, ACTOR, createInput)).toMatchObject({ ok: false, code: 'not_found' });
  });

  it('refuses the 31st goal with conflict', async () => {
    mockLoadAccess.mockResolvedValue(coach());
    const rows = Array.from({ length: 30 }, (_, i) => ({ sort_order: i }));
    const { db, calls } = setup({ 'player_season_goals.select': { data: rows } });
    const result = await createSeasonGoal(db, ACTOR, createInput);
    expect(result).toEqual({ ok: false, code: 'conflict', error: 'This player already has 30 goals this season.' });
    expect(calls.some((c) => c.op === 'insert')).toBe(false);
  });

  it('refuses a season of another team with invalid', async () => {
    mockLoadAccess.mockResolvedValue(coach());
    const { db, calls } = setup({ 'seasons.select': { data: null } });
    const result = await createSeasonGoal(db, ACTOR, createInput);
    expect(result).toMatchObject({ ok: false, code: 'invalid' });
    expect(calls.find((c) => c.table === 'seasons')?.filters).toMatchObject({ id: SEASON, team_id: TEAM });
    expect(calls.some((c) => c.op === 'insert')).toBe(false);
  });

  it('rejects a stat goal without a target before touching the database', async () => {
    const { db, calls } = setup();
    const result = await createSeasonGoal(db, ACTOR, { ...createInput, metric: 'avg' });
    expect(result).toMatchObject({ ok: false, code: 'invalid' });
    expect(calls).toHaveLength(0);
  });

  it('reports a database error and answers failed', async () => {
    mockLoadAccess.mockResolvedValue(coach());
    const { db } = setup({ 'player_season_goals.insert': { error: { message: 'boom' } } });
    const result = await createSeasonGoal(db, ACTOR, createInput);
    expect(result).toMatchObject({ ok: false, code: 'failed' });
    expect(mockReportError).toHaveBeenCalledWith(
      'player-development.write',
      expect.anything(),
      expect.objectContaining({ teamId: TEAM, userId: ACTOR, details: expect.objectContaining({ playerId: PLAYER }) }),
    );
  });
});

describe('updateSeasonGoal', () => {
  it('lets a coach edit a player goal', async () => {
    mockLoadAccess.mockResolvedValue(coach());
    const { db } = setup({ 'player_season_goals.select': { data: goalRow({ created_by_role: 'player' }) } });
    expect(await updateSeasonGoal(db, ACTOR, { ...updateInput, status: 'achieved' })).toEqual({ ok: true, data: { goalId: GOAL } });
  });

  it('refuses the player editing a coach goal', async () => {
    mockLoadAccess.mockResolvedValue(player());
    const { db, calls } = setup({ 'player_season_goals.select': { data: goalRow() } });
    expect(await updateSeasonGoal(db, ACTOR, { ...updateInput, title: 'x' })).toMatchObject({ ok: false, code: 'forbidden' });
    expect(updates(calls)).toHaveLength(0);
  });

  it('lets the player edit their own goal', async () => {
    mockLoadAccess.mockResolvedValue(player());
    const { db } = setup({ 'player_season_goals.select': { data: goalRow({ created_by_role: 'player' }) } });
    expect((await updateSeasonGoal(db, ACTOR, { ...updateInput, title: 'x' })).ok).toBe(true);
  });

  it('answers conflict on a stale expectedUpdatedAt before any update', async () => {
    mockLoadAccess.mockResolvedValue(coach());
    const { db, calls } = setup({ 'player_season_goals.select': { data: goalRow({ updated_at: '2026-12-02T10:00:00+00:00' }) } });
    expect(await updateSeasonGoal(db, ACTOR, { ...updateInput, title: 'x' })).toMatchObject({ ok: false, code: 'conflict' });
    expect(updates(calls)).toHaveLength(0);
  });

  it('uses the shared stale-edit message', async () => {
    mockLoadAccess.mockResolvedValue(coach());
    const { db } = setup({ 'player_season_goals.select': { data: goalRow({ updated_at: '2026-12-02T10:00:00+00:00' }) } });
    const result = await updateSeasonGoal(db, ACTOR, { ...updateInput, title: 'x' });
    expect(STALE_EDIT_MESSAGE).toBe('This changed since you opened it. Reload and try again.');
    expect(result).toEqual({ ok: false, code: 'conflict', error: STALE_EDIT_MESSAGE });
  });

  it('answers conflict when the guarded update matches no row', async () => {
    mockLoadAccess.mockResolvedValue(coach());
    const { db } = setup({
      'player_season_goals.select': { data: goalRow() },
      'player_season_goals.update': { data: null },
    });
    expect(await updateSeasonGoal(db, ACTOR, { ...updateInput, title: 'x' })).toMatchObject({ ok: false, code: 'conflict' });
  });

  it('answers not_found for a goal of another player', async () => {
    mockLoadAccess.mockResolvedValue(coach());
    const { db, calls } = setup({ 'player_season_goals.select': { data: null } });
    expect(await updateSeasonGoal(db, ACTOR, { ...updateInput, goalId: OTHER, title: 'x' })).toMatchObject({ ok: false, code: 'not_found' });
    expect(calls.find((c) => c.op === 'select' && c.table === 'player_season_goals')?.filters).toMatchObject({ id: OTHER, team_id: TEAM, player_id: PLAYER });
  });

  it('clears the target when the metric is set to null', async () => {
    mockLoadAccess.mockResolvedValue(coach());
    const { db, calls } = setup({ 'player_season_goals.select': { data: goalRow({ metric: 'avg', target_value: 0.4 }) } });
    const result = await updateSeasonGoal(db, ACTOR, { ...updateInput, metric: null });
    expect(result.ok).toBe(true);
    expect(updates(calls)[0].payload).toMatchObject({ metric: null, target_value: null });
  });

  it('refuses a target when the merged metric is null', async () => {
    mockLoadAccess.mockResolvedValue(coach());
    const { db, calls } = setup({ 'player_season_goals.select': { data: goalRow() } });
    const result = await updateSeasonGoal(db, ACTOR, { ...updateInput, targetValue: 5 });
    expect(result).toMatchObject({ ok: false, code: 'invalid' });
    expect(updates(calls)).toHaveLength(0);
  });

  it('refuses a metric with no target on a goal that had none', async () => {
    mockLoadAccess.mockResolvedValue(coach());
    const { db } = setup({ 'player_season_goals.select': { data: goalRow() } });
    expect(await updateSeasonGoal(db, ACTOR, { ...updateInput, metric: 'avg' })).toMatchObject({ ok: false, code: 'invalid' });
  });

  it('keeps an existing stat goal valid when only the title changes', async () => {
    mockLoadAccess.mockResolvedValue(coach());
    const { db, calls } = setup({ 'player_season_goals.select': { data: goalRow({ metric: 'avg', target_value: 0.4 }) } });
    expect((await updateSeasonGoal(db, ACTOR, { ...updateInput, title: 'New' })).ok).toBe(true);
    expect(updates(calls)[0].payload).toEqual({ title: 'New' });
  });
});

describe('deleteSeasonGoal', () => {
  /** True when an ISO time is the undo cutoff of a call made between `before` and now. */
  const isCutoff = (value: unknown, before: number) => {
    const at = Date.parse(value as string);
    return at >= before - GOAL_UNDO_WINDOW_MS && at <= Date.now() - GOAL_UNDO_WINDOW_MS;
  };

  it('lets a coach delete any goal, soft-deleting it so its notes stay linked', async () => {
    mockLoadAccess.mockResolvedValue(coach());
    const before = Date.now();
    const { db, calls } = setup({ 'player_season_goals.select': { data: goalRow() } });
    expect(await deleteSeasonGoal(db, ACTOR, baseKeys)).toEqual({ ok: true, data: { goalId: GOAL } });
    const [softDelete] = updates(calls);
    expect(softDelete.filters).toEqual({ id: GOAL, 'deleted_at is': null });
    const deletedAt = Date.parse((softDelete.payload as { deleted_at: string }).deleted_at);
    expect(deletedAt).toBeGreaterThanOrEqual(before);
    expect(deletedAt).toBeLessThanOrEqual(Date.now());
    expect(calls.some((c) => c.op === 'delete' && c.filters.id === GOAL)).toBe(false);
  });

  it('purges this player’s season goals deleted longer ago than the undo window', async () => {
    mockLoadAccess.mockResolvedValue(coach());
    const before = Date.now();
    const { db, calls } = setup({ 'player_season_goals.select': { data: goalRow() } });
    await deleteSeasonGoal(db, ACTOR, baseKeys);
    const purges = calls.filter((c) => c.table === 'player_season_goals' && c.op === 'delete');
    expect(purges).toHaveLength(1);
    const { 'deleted_at<': cutoff, ...scope } = purges[0].filters;
    expect(scope).toEqual({ team_id: TEAM, player_id: PLAYER, season_id: SEASON });
    expect(isCutoff(cutoff, before)).toBe(true);
  });

  it('still answers ok when the purge fails, and reports it', async () => {
    mockLoadAccess.mockResolvedValue(coach());
    const { db } = setup({
      'player_season_goals.select': { data: goalRow() },
      'player_season_goals.delete': { error: { message: 'boom' } },
    });
    expect(await deleteSeasonGoal(db, ACTOR, baseKeys)).toEqual({ ok: true, data: { goalId: GOAL } });
    expect(mockReportError).toHaveBeenCalledWith(
      'player-development.write',
      expect.anything(),
      expect.objectContaining({ details: expect.objectContaining({ step: 'purge' }) }),
    );
  });

  it('looks only among goals that are not deleted', async () => {
    mockLoadAccess.mockResolvedValue(coach());
    const { db, calls } = setup({ 'player_season_goals.select': { data: null } });
    expect(await deleteSeasonGoal(db, ACTOR, baseKeys)).toMatchObject({ ok: false, code: 'not_found' });
    expect(calls[0].filters).toMatchObject({ id: GOAL, 'deleted_at is': null });
    expect(updates(calls)).toHaveLength(0);
  });

  it('refuses the player deleting a coach goal', async () => {
    mockLoadAccess.mockResolvedValue(player());
    const { db, calls } = setup({ 'player_season_goals.select': { data: goalRow() } });
    expect(await deleteSeasonGoal(db, ACTOR, baseKeys)).toMatchObject({ ok: false, code: 'forbidden' });
    expect(calls.some((c) => c.op === 'delete' || c.op === 'update')).toBe(false);
  });

  it('refuses a parent', async () => {
    mockLoadAccess.mockResolvedValue(access({ isParent: true }));
    const { db } = setup({ 'player_season_goals.select': { data: goalRow({ created_by_role: 'player' }) } });
    expect(await deleteSeasonGoal(db, ACTOR, baseKeys)).toMatchObject({ ok: false, code: 'forbidden' });
  });
});

describe('restoreSeasonGoal', () => {
  const deleted = goalRow({ deleted_at: new Date().toISOString() });
  const lookupOr = (siblings: unknown[]) => (call: FakeCall) => ({ data: call.filters.id ? deleted : siblings });

  it('lets a coach restore a goal deleted within the window, keeping its id and everything else', async () => {
    mockLoadAccess.mockResolvedValue(coach());
    const before = Date.now();
    const { db, calls } = setup({ 'player_season_goals.select': lookupOr([]) });
    expect(await restoreSeasonGoal(db, ACTOR, baseKeys)).toEqual({ ok: true, data: { goalId: GOAL } });

    const lookup = calls.find((c) => c.op === 'select' && c.filters.id === GOAL);
    expect(lookup?.filters).toMatchObject({ id: GOAL, team_id: TEAM, player_id: PLAYER });
    expect(Date.parse(lookup?.filters['deleted_at>='] as string)).toBeGreaterThanOrEqual(before - GOAL_UNDO_WINDOW_MS);

    const [restore] = updates(calls);
    expect(restore.payload).toEqual({ deleted_at: null });
    expect(restore.filters).toMatchObject({ id: GOAL });
    expect(Date.parse(restore.filters['deleted_at>='] as string)).toBeGreaterThanOrEqual(before - GOAL_UNDO_WINDOW_MS);
    expect(calls.some((c) => c.op === 'insert' || c.op === 'delete')).toBe(false);
  });

  it('lets the player restore their own goal', async () => {
    mockLoadAccess.mockResolvedValue(player());
    const { db } = setup({
      'player_season_goals.select': (call: FakeCall) => ({ data: call.filters.id ? { ...deleted, created_by_role: 'player' } : [] }),
    });
    expect((await restoreSeasonGoal(db, ACTOR, baseKeys)).ok).toBe(true);
  });

  it('refuses the player restoring a coach goal', async () => {
    mockLoadAccess.mockResolvedValue(player());
    const { db, calls } = setup({ 'player_season_goals.select': lookupOr([]) });
    expect(await restoreSeasonGoal(db, ACTOR, baseKeys)).toMatchObject({ ok: false, code: 'forbidden' });
    expect(updates(calls)).toHaveLength(0);
  });

  it('answers not_found for a goal deleted too long ago, or never deleted', async () => {
    mockLoadAccess.mockResolvedValue(coach());
    const { db, calls } = setup({ 'player_season_goals.select': { data: null } });
    expect(await restoreSeasonGoal(db, ACTOR, baseKeys)).toMatchObject({ ok: false, code: 'not_found' });
    expect(updates(calls)).toHaveLength(0);
  });

  it('answers not_found when the goal was purged between the lookup and the restore', async () => {
    mockLoadAccess.mockResolvedValue(coach());
    const { db } = setup({ 'player_season_goals.select': lookupOr([]), 'player_season_goals.update': { data: null } });
    expect(await restoreSeasonGoal(db, ACTOR, baseKeys)).toMatchObject({ ok: false, code: 'not_found' });
  });

  it('refuses a restore that would make a 31st goal', async () => {
    mockLoadAccess.mockResolvedValue(coach());
    const live = Array.from({ length: 30 }, (_, i) => ({ id: `g${i}` }));
    const { db, calls } = setup({ 'player_season_goals.select': lookupOr(live) });
    expect(await restoreSeasonGoal(db, ACTOR, baseKeys)).toMatchObject({ ok: false, code: 'conflict' });
    const count = calls.find((c) => c.op === 'select' && !c.filters.id);
    expect(count?.filters).toEqual({ team_id: TEAM, player_id: PLAYER, season_id: SEASON, 'deleted_at is': null });
    expect(updates(calls)).toHaveLength(0);
  });
});

describe('soft-deleted season goals', () => {
  it('are left out of the 30-goal count', async () => {
    mockLoadAccess.mockResolvedValue(coach());
    const { db, calls } = setup();
    await createSeasonGoal(db, ACTOR, createInput);
    expect(calls.find((c) => c.table === 'player_season_goals' && c.op === 'select')?.filters).toMatchObject({ 'deleted_at is': null });
  });

  it('can not be edited: the lookup skips them, so the update answers not_found', async () => {
    mockLoadAccess.mockResolvedValue(coach());
    const { db, calls } = setup({ 'player_season_goals.select': { data: null } });
    expect(await updateSeasonGoal(db, ACTOR, { ...updateInput, title: 'x' })).toMatchObject({ ok: false, code: 'not_found' });
    expect(calls[0].filters).toMatchObject({ 'deleted_at is': null });
  });

  it('are not siblings when moving a goal', async () => {
    mockLoadAccess.mockResolvedValue(coach());
    const { db, calls } = setup({
      'player_season_goals.select': (call: FakeCall) => ({ data: call.filters.id ? goalRow() : [goalRow()] }),
    });
    await moveSeasonGoal(db, ACTOR, { ...baseKeys, direction: 'down' });
    const siblings = calls.filter((c) => c.op === 'select' && !c.filters.id);
    expect(siblings[0].filters).toMatchObject({ season_id: SEASON, 'deleted_at is': null });
  });
});

describe('moveSeasonGoal', () => {
  const siblings = [
    goalRow({ id: 'a', sort_order: 0 }),
    goalRow({ id: GOAL, sort_order: 1 }),
    goalRow({ id: 'c', sort_order: 2 }),
  ];

  it('swaps sort_order with the neighbour above', async () => {
    mockLoadAccess.mockResolvedValue(coach());
    const { db, calls } = setup({
      'player_season_goals.select': (call: FakeCall) => ({ data: call.filters.id ? goalRow({ sort_order: 1 }) : siblings }),
    });
    expect((await moveSeasonGoal(db, ACTOR, { ...baseKeys, direction: 'up' })).ok).toBe(true);
    const ups = updates(calls);
    expect(ups).toHaveLength(2);
    expect(ups.find((u) => u.filters.id === GOAL)?.payload).toEqual({ sort_order: 0 });
    expect(ups.find((u) => u.filters.id === 'a')?.payload).toEqual({ sort_order: 1 });
  });

  it('does nothing at the top of the list', async () => {
    mockLoadAccess.mockResolvedValue(coach());
    const { db, calls } = setup({
      'player_season_goals.select': (call: FakeCall) => ({ data: call.filters.id ? goalRow() : [goalRow(), ...siblings.slice(2)] }),
    });
    expect((await moveSeasonGoal(db, ACTOR, { ...baseKeys, direction: 'up' })).ok).toBe(true);
    expect(updates(calls)).toHaveLength(0);
  });

  it('refuses the player moving a coach goal', async () => {
    mockLoadAccess.mockResolvedValue(player());
    const { db } = setup({ 'player_season_goals.select': { data: goalRow() } });
    expect(await moveSeasonGoal(db, ACTOR, { ...baseKeys, direction: 'down' })).toMatchObject({ ok: false, code: 'forbidden' });
  });

  it('moves the last goal up over gaps', async () => {
    mockLoadAccess.mockResolvedValue(coach());
    const rows = [
      { id: 'a', sort_order: 3, created_at: '2026-12-01T09:00:00+00:00' },
      { id: 'c', sort_order: 4, created_at: '2026-12-01T09:01:00+00:00' },
      { id: GOAL, sort_order: 5, created_at: '2026-12-01T09:02:00+00:00' },
    ];
    const { db, calls } = setup({
      'player_season_goals.select': (call: FakeCall) => ({ data: call.filters.id ? goalRow() : rows }),
    });
    await moveSeasonGoal(db, ACTOR, { ...baseKeys, direction: 'up' });
    const final = new Map(rows.map((r) => [r.id, r.sort_order]));
    for (const u of updates(calls)) final.set(u.filters.id as string, (u.payload as { sort_order: number }).sort_order);
    expect([...final.entries()].sort((x, y) => x[1] - y[1]).map(([id]) => id)).toEqual(['a', GOAL, 'c']);
    expect([...final.values()].sort()).toEqual([0, 1, 2]);
  });

  it('renumbers tied sort_orders into distinct positions', async () => {
    mockLoadAccess.mockResolvedValue(coach());
    const rows = [
      { id: 'a', sort_order: 0, created_at: '2026-12-01T09:00:00+00:00' },
      { id: GOAL, sort_order: 0, created_at: '2026-12-01T09:01:00+00:00' },
      { id: 'c', sort_order: 0, created_at: '2026-12-01T09:02:00+00:00' },
    ];
    const { db, calls } = setup({
      'player_season_goals.select': (call: FakeCall) => ({ data: call.filters.id ? goalRow() : rows }),
    });
    await moveSeasonGoal(db, ACTOR, { ...baseKeys, direction: 'down' });
    const final = new Map(rows.map((r) => [r.id, r.sort_order]));
    for (const u of updates(calls)) final.set(u.filters.id as string, (u.payload as { sort_order: number }).sort_order);
    expect(final.get('a')).toBe(0);
    expect(final.get('c')).toBe(1);
    expect(final.get(GOAL)).toBe(2);
  });
});

describe('plan gate (goals & notes)', () => {
  const refusal = { ok: false, code: 'forbidden', error: "This team's plan doesn't include Goals & notes." } as const;

  it('refuses a coach every season goal write when the team lacks goals and notes', async () => {
    mockLoadAccess.mockResolvedValue(coach());
    mockPlanRefusal.mockResolvedValue(refusal);
    const { db, calls } = setup({ 'player_season_goals.select': { data: goalRow() } });
    expect(await createSeasonGoal(db, ACTOR, createInput)).toEqual(refusal);
    expect(await updateSeasonGoal(db, ACTOR, { ...updateInput, title: 'x' })).toEqual(refusal);
    expect(await deleteSeasonGoal(db, ACTOR, baseKeys)).toEqual(refusal);
    expect(await restoreSeasonGoal(db, ACTOR, baseKeys)).toEqual(refusal);
    expect(await moveSeasonGoal(db, ACTOR, { ...baseKeys, direction: 'up' })).toEqual(refusal);
    expect(mockPlanRefusal).toHaveBeenCalledWith(db, TEAM);
    expect(calls.filter((c) => c.table === 'player_season_goals' || c.table === 'seasons')).toHaveLength(0);
  });

  it('keeps not_found for a stranger without checking the plan', async () => {
    mockLoadAccess.mockResolvedValue(access({ canView: false }));
    mockPlanRefusal.mockResolvedValue(refusal);
    const { db } = setup();
    expect(await createSeasonGoal(db, ACTOR, createInput)).toMatchObject({ code: 'not_found' });
    expect(await deleteSeasonGoal(db, ACTOR, baseKeys)).toMatchObject({ code: 'not_found' });
    expect(mockPlanRefusal).not.toHaveBeenCalled();
  });
});
