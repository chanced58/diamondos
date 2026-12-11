import { loadPlayerDevelopment } from '../load-development';
import { fakeDb, type FakeResult, type FakeResultFor } from '../../__tests__/fake-db';

const mockAccess = jest.fn();
jest.mock('../authorize', () => ({
  loadDevelopmentAccess: (...args: unknown[]) => mockAccess(...args),
  developmentPlanRefusal: (...args: unknown[]) => mockPlanRefusal(...args),
}));
const mockPlanRefusal = jest.fn();
const mockReadNotes = jest.fn();
jest.mock('../player-notes', () => ({
  readNotesPage: (...args: unknown[]) => mockReadNotes(...args),
}));
const mockStats = jest.fn();
jest.mock('@/lib/stats/load-season-stats', () => ({
  loadTeamSeasonStats: (...args: unknown[]) => mockStats(...args),
}));
const mockReportError = jest.fn();
jest.mock('@/lib/errors/report-error', () => ({
  reportError: (...args: unknown[]) => mockReportError(...args),
}));

const TEAM = '44444444-4444-4444-8444-444444444444';
const PLAYER = '55555555-5555-4555-8555-555555555555';
const ACTOR = '22222222-2222-4222-8222-222222222222';
const LOGIN = '11111111-1111-4111-8111-111111111111';
const ACTIVE_SEASON = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OLD_SEASON = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const OTHER_TEAM_SEASON = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const COACH_GOAL = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const PLAYER_GOAL = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const PERSONAL = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
const COACH_USER = '33333333-3333-4333-8333-333333333333';

const baseAccess = {
  canView: true,
  isCoach: false,
  isPlayer: false,
  isParent: false,
  canDeleteAnyNote: false,
  playerUserId: LOGIN,
  rosterActive: true,
  personalGoalsHidden: false,
  actorName: 'Pat Actor',
};
const as = (overrides: Record<string, unknown>) => mockAccess.mockResolvedValue({ ...baseAccess, ...overrides });

const seasonRows = [
  { id: OLD_SEASON, name: 'Spring 2025', is_active: false },
  { id: ACTIVE_SEASON, name: 'Spring 2026', is_active: true },
];
const goalRow = (overrides: Record<string, unknown> = {}) => ({
  id: COACH_GOAL,
  title: 'Raise OBP',
  details: null,
  category: 'hitting',
  metric: 'obp',
  target_value: 0.4,
  status: 'active',
  created_by: COACH_USER,
  created_by_role: 'coach',
  sort_order: 0,
  created_at: '2026-12-01T09:00:00+00:00',
  updated_at: '2026-12-01T10:00:00+00:00',
  ...overrides,
});
const personalRow = (overrides: Record<string, unknown> = {}) => ({
  id: PERSONAL,
  title: 'Get faster',
  details: null,
  target_date: null,
  status: 'active',
  sort_order: 0,
  created_at: '2026-12-01T09:00:00+00:00',
  updated_at: '2026-12-01T10:00:00+00:00',
  ...overrides,
});

function setup(results: Record<string, FakeResult | FakeResult[] | FakeResultFor> = {}) {
  return fakeDb({
    'players.select': { data: { first_name: 'Sam', last_name: 'Slugger', user_id: LOGIN } },
    'seasons.select': { data: seasonRows },
    'player_season_goals.select': { data: [] },
    'player_personal_goals.select': { data: [] },
    'user_profiles.select': { data: [{ id: COACH_USER, first_name: 'Chris', last_name: 'Coach' }] },
    ...results,
  });
}

const input = (extra: Record<string, unknown> = {}) => ({ teamId: TEAM, playerId: PLAYER, ...extra });
const okData = async (db: ReturnType<typeof setup>['db'], extra: Record<string, unknown> = {}) => {
  const result = await loadPlayerDevelopment(db, ACTOR, input(extra));
  if (!result.ok) throw new Error(`expected ok, got ${result.code}`);
  return result.data;
};

const batting = { playerId: PLAYER, plateAppearances: 20, obp: 0.35 };

beforeEach(() => {
  jest.clearAllMocks();
  mockPlanRefusal.mockResolvedValue(null);
  mockReadNotes.mockResolvedValue({ notes: [], nextCursor: null });
  mockStats.mockResolvedValue({ batting: [batting], pitching: [], statInnings: 7 });
  as({ isCoach: true });
});

describe('loadPlayerDevelopment', () => {
  it('rejects invalid input', async () => {
    const { db } = setup();
    expect(await loadPlayerDevelopment(db, ACTOR, { teamId: 'nope' })).toMatchObject({ ok: false, code: 'invalid' });
  });

  it('answers not_found when the actor cannot view the player', async () => {
    as({ canView: false });
    const { db } = setup();
    expect(await loadPlayerDevelopment(db, ACTOR, input())).toMatchObject({ ok: false, code: 'not_found' });
    expect(mockReadNotes).not.toHaveBeenCalled();
  });

  it('leaves the coachNotes key out for a non-coach and never reads the coach section', async () => {
    as({ isPlayer: true });
    const { db } = setup();
    const data = await okData(db);
    expect('coachNotes' in data).toBe(false);
    expect(mockReadNotes.mock.calls.map((call) => call[4])).toEqual(['shared']);
  });

  it('includes coachNotes for a coach', async () => {
    mockReadNotes.mockImplementation(async (...args: unknown[]) => ({
      notes: [],
      nextCursor: args[4] === 'coach' ? 'coach-cursor' : null,
    }));
    const { db } = setup();
    const data = await okData(db);
    expect(data.coachNotes).toEqual({ notes: [], nextCursor: 'coach-cursor' });
    expect(data.can.isCoach).toBe(true);
  });

  it('lists the seasons active first and defaults to the active one', async () => {
    const { db } = setup();
    const data = await okData(db);
    expect(data.seasons.map((s) => s.id)).toEqual([ACTIVE_SEASON, OLD_SEASON]);
    expect(data.seasonId).toBe(ACTIVE_SEASON);
  });

  it('uses a requested season of this team', async () => {
    const { db, calls } = setup();
    const data = await okData(db, { seasonId: OLD_SEASON });
    expect(data.seasonId).toBe(OLD_SEASON);
    expect(calls.find((c) => c.table === 'player_season_goals')!.filters.season_id).toBe(OLD_SEASON);
  });

  it('falls back to the active season when the requested one belongs to another team', async () => {
    const { db } = setup();
    expect((await okData(db, { seasonId: OTHER_TEAM_SEASON })).seasonId).toBe(ACTIVE_SEASON);
  });

  it('falls back to the newest season when none is active', async () => {
    const { db } = setup({ 'seasons.select': { data: seasonRows.map((s) => ({ ...s, is_active: false })) } });
    expect((await okData(db)).seasonId).toBe(OLD_SEASON);
  });

  it('has a null season, no season goals and no add right when the team has no seasons', async () => {
    const { db, calls } = setup({ 'seasons.select': { data: [] } });
    const data = await okData(db);
    expect(data.seasonId).toBeNull();
    expect(data.seasonGoals).toEqual([]);
    expect(data.can.addSeasonGoal).toBe(false);
    expect(calls.some((c) => c.table === 'player_season_goals')).toBe(false);
  });

  it('computes progress from the season stats for the team and season', async () => {
    const { db } = setup({ 'player_season_goals.select': { data: [goalRow()] } });
    const data = await okData(db);
    expect(mockStats).toHaveBeenCalledWith(db, TEAM, { seasonId: ACTIVE_SEASON, includeCatcher: false, includeOpponents: false });
    expect(data.seasonGoals[0].progress).toMatchObject({ current: 0.35, target: 0.4, met: false });
    expect(data.seasonGoals[0].createdByName).toBe('Chris Coach');
  });

  it('gives a goal with no metric no progress and does not load stats', async () => {
    const { db } = setup({ 'player_season_goals.select': { data: [goalRow({ metric: null, target_value: null })] } });
    const data = await okData(db);
    expect(data.seasonGoals[0].progress).toBeNull();
    expect(mockStats).not.toHaveBeenCalled();
  });

  it('keeps the goals with null progress and reports once when the stats load fails', async () => {
    mockStats.mockRejectedValue(new Error('stats down'));
    const { db } = setup({ 'player_season_goals.select': { data: [goalRow()] } });
    const data = await okData(db);
    expect(data.seasonGoals).toHaveLength(1);
    expect(data.seasonGoals[0].progress).toBeNull();
    expect(mockReportError).toHaveBeenCalledTimes(1);
    expect(mockReportError).toHaveBeenCalledWith(
      'player-development.stats',
      expect.any(Error),
      expect.objectContaining({ teamId: TEAM, userId: ACTOR, details: expect.objectContaining({ playerId: PLAYER }) }),
    );
  });

  it('falls back to "Team member" when the goal author has no profile', async () => {
    const { db } = setup({
      'player_season_goals.select': { data: [goalRow({ created_by: null })] },
      'user_profiles.select': { data: [] },
    });
    expect((await okData(db)).seasonGoals[0].createdByName).toBe('Team member');
  });

  it('lets a coach edit and delete every season goal', async () => {
    const { db } = setup({
      'player_season_goals.select': { data: [goalRow(), goalRow({ id: PLAYER_GOAL, created_by_role: 'player', sort_order: 1 })] },
    });
    const data = await okData(db);
    expect(data.seasonGoals.map((g) => [g.canEdit, g.canDelete])).toEqual([[true, true], [true, true]]);
  });

  it('lets a player change only the goals a player wrote', async () => {
    as({ isPlayer: true });
    const { db } = setup({
      'player_season_goals.select': { data: [goalRow(), goalRow({ id: PLAYER_GOAL, created_by_role: 'player', sort_order: 1 })] },
    });
    const data = await okData(db);
    expect(data.seasonGoals.map((g) => [g.canEdit, g.canDelete])).toEqual([[false, false], [true, true]]);
  });

  it('lets a parent change no season goal', async () => {
    as({ isParent: true });
    const { db } = setup({
      'player_season_goals.select': { data: [goalRow({ created_by_role: 'player' })] },
    });
    expect((await okData(db)).seasonGoals[0]).toMatchObject({ canEdit: false, canDelete: false });
  });

  it('orders season and personal goals by sort order, then creation', async () => {
    const { db, calls } = setup();
    await okData(db);
    expect(calls.find((c) => c.table === 'player_season_goals')!.orders).toEqual(['sort_order', 'created_at', 'id']);
    expect(calls.find((c) => c.table === 'player_personal_goals')!.orders).toEqual(['sort_order', 'created_at', 'id']);
  });

  it('leaves out soft-deleted season and personal goals', async () => {
    const { db, calls } = setup();
    await okData(db);
    expect(calls.find((c) => c.table === 'player_season_goals')!.filters).toMatchObject({ 'deleted_at is': null });
    expect(calls.find((c) => c.table === 'player_personal_goals')!.filters).toMatchObject({ 'deleted_at is': null });
  });

  it('sets the add rights from the actor', async () => {
    const cases: Array<[Record<string, unknown>, boolean, boolean]> = [
      [{ isCoach: true }, true, true],
      [{ isPlayer: true }, true, true],
      [{ isParent: true }, false, true],
      [{}, false, false],
    ];
    for (const [overrides, addSeasonGoal, addSharedNote] of cases) {
      as(overrides);
      const { db } = setup();
      expect((await okData(db)).can).toMatchObject({ addSeasonGoal, addSharedNote });
    }
  });

  it('shows personal goals with edit rights for the player and a parent only', async () => {
    const rows = { 'player_personal_goals.select': { data: [personalRow()] } };
    as({ isPlayer: true });
    let data = await okData(setup(rows).db);
    expect(data.personalGoals).toMatchObject({ state: 'shown', canAdd: true, canHide: true, hidden: false });
    expect(data.personalGoals.goals[0].canEdit).toBe(true);

    as({ isParent: true });
    data = await okData(setup(rows).db);
    expect(data.personalGoals).toMatchObject({ state: 'shown', canAdd: true, canHide: false });
    expect(data.personalGoals.goals[0].canEdit).toBe(true);

    as({ isCoach: true });
    data = await okData(setup(rows).db);
    expect(data.personalGoals).toMatchObject({ state: 'shown', canAdd: false, canHide: false });
    expect(data.personalGoals.goals[0].canEdit).toBe(false);
  });

  it('reports no_login without reading goals when the player has no login', async () => {
    as({ isCoach: true, playerUserId: null });
    const { db, calls } = setup();
    const data = await okData(db);
    expect(data.personalGoals).toEqual({ state: 'no_login', goals: [], canAdd: false, canHide: false, hidden: false });
    expect(calls.some((c) => c.table === 'player_personal_goals')).toBe(false);
  });

  it('shows nothing of a deactivated player\'s personal goals, not the invitation message', async () => {
    as({ isCoach: true, playerUserId: null, rosterActive: false });
    const { db, calls } = setup({ 'player_personal_goals.select': { data: [personalRow()] } });
    const data = await okData(db);
    expect(data.personalGoals).toEqual({ state: 'hidden', goals: [], canAdd: false, canHide: false, hidden: false });
    expect(calls.some((c) => c.table === 'player_personal_goals')).toBe(false);
  });

  it('hides personal goals from everyone but the player when hidden from the team', async () => {
    as({ isCoach: true, personalGoalsHidden: true });
    const { db, calls } = setup({ 'player_personal_goals.select': { data: [personalRow()] } });
    const data = await okData(db);
    expect(data.personalGoals).toEqual({ state: 'hidden', goals: [], canAdd: false, canHide: false, hidden: true });
    expect(calls.some((c) => c.table === 'player_personal_goals')).toBe(false);
  });

  it('still shows the player their hidden goals, flagged hidden', async () => {
    as({ isPlayer: true, personalGoalsHidden: true });
    const { db } = setup({ 'player_personal_goals.select': { data: [personalRow()] } });
    const data = await okData(db);
    expect(data.personalGoals).toMatchObject({ state: 'hidden', canAdd: true, canHide: true, hidden: true });
    expect(data.personalGoals.goals).toHaveLength(1);
  });

  it('loads a note whose goal was deleted with a null seasonGoalId', async () => {
    mockReadNotes.mockResolvedValue({
      notes: [{ id: PLAYER_GOAL, section: 'shared', body: 'x', authorName: null, authorRole: null, seasonGoalId: null, personalGoalId: null, createdAt: 'a', updatedAt: 'b', canEdit: false, canDelete: false }],
      nextCursor: null,
    });
    const { db } = setup();
    expect((await okData(db)).sharedNotes.notes[0].seasonGoalId).toBeNull();
  });

  it('answers failed and reports a read failure', async () => {
    const { db } = setup({ 'seasons.select': { error: { message: 'boom' } } });
    expect(await loadPlayerDevelopment(db, ACTOR, input())).toMatchObject({ ok: false, code: 'failed' });
    expect(mockReportError).toHaveBeenCalledWith('player-development.read', expect.anything(), expect.objectContaining({ teamId: TEAM }));
  });
});

describe('loadPlayerDevelopment plan gate', () => {
  const refusal = { ok: false, code: 'forbidden', error: "This team's plan doesn't include Goals & notes." } as const;

  it('refuses a viewer when the team lacks goals and notes, reading nothing', async () => {
    mockPlanRefusal.mockResolvedValue(refusal);
    const { db, calls } = setup();
    expect(await loadPlayerDevelopment(db, ACTOR, input())).toEqual(refusal);
    expect(mockPlanRefusal).toHaveBeenCalledWith(db, TEAM);
    expect(calls).toHaveLength(0);
    expect(mockReadNotes).not.toHaveBeenCalled();
  });

  it('answers not_found to a stranger without checking the plan', async () => {
    as({ canView: false });
    mockPlanRefusal.mockResolvedValue(refusal);
    const { db } = setup();
    expect(await loadPlayerDevelopment(db, ACTOR, input())).toMatchObject({ code: 'not_found' });
    expect(mockPlanRefusal).not.toHaveBeenCalled();
  });
});
