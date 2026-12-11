import { createPlayerNote, deletePlayerNote, listPlayerNotes, readNotesPage, updatePlayerNote } from '../player-notes';
import { STALE_EDIT_MESSAGE } from '../messages';
import { fakeDb, type FakeResult, type FakeResultFor } from '../../__tests__/fake-db';

const mockAccess = jest.fn();
jest.mock('../authorize', () => ({
  loadDevelopmentAccess: (...args: unknown[]) => mockAccess(...args),
  developmentPlanRefusal: (...args: unknown[]) => mockPlanRefusal(...args),
}));
const mockPlanRefusal = jest.fn();
const mockReportError = jest.fn();
jest.mock('@/lib/errors/report-error', () => ({
  reportError: (...args: unknown[]) => mockReportError(...args),
}));

const TEAM = '44444444-4444-4444-8444-444444444444';
const PLAYER = '55555555-5555-4555-8555-555555555555';
const ACTOR = '22222222-2222-4222-8222-222222222222';
const OTHER = '66666666-6666-4666-8666-666666666666';
const LOGIN = '11111111-1111-4111-8111-111111111111';
const NOTE = '77777777-7777-4777-8777-777777777777';
const SEASON_GOAL = '88888888-8888-4888-8888-888888888888';
const PERSONAL_GOAL = '99999999-9999-4999-8999-999999999999';
const UPDATED = '2026-12-01T10:00:00+00:00';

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
const asCoach = () => as({ isCoach: true });
const asHeadCoach = () => as({ isCoach: true, canDeleteAnyNote: true });
const asPlayer = () => as({ isPlayer: true });
const asParent = () => as({ isParent: true });
const asStaff = () => as({});
const asOutsider = () => as({ canView: false });

const noteRow = (overrides: Record<string, unknown> = {}) => ({
  id: NOTE,
  team_id: TEAM,
  player_id: PLAYER,
  section: 'shared',
  body: 'Nice at-bat',
  season_goal_id: null,
  personal_goal_id: null,
  author_user_id: ACTOR,
  author_role: 'coach',
  author_name: 'Pat Actor',
  created_at: '2026-12-01T09:00:00+00:00',
  updated_at: UPDATED,
  ...overrides,
});

function setup(results: Record<string, FakeResult | FakeResult[] | FakeResultFor> = {}) {
  return fakeDb({
    'player_notes.select': { data: [] },
    'player_notes.insert': { data: { id: NOTE } },
    'player_notes.update': { data: { id: NOTE } },
    'player_notes.delete': { data: null },
    'player_season_goals.select': { data: { id: SEASON_GOAL } },
    'player_personal_goals.select': { data: { id: PERSONAL_GOAL } },
    ...results,
  });
}

beforeEach(() => {
  mockAccess.mockReset();
  mockReportError.mockReset();
  mockPlanRefusal.mockReset().mockResolvedValue(null);
});

const listInput = (section: 'shared' | 'coach', cursor?: string) => ({ teamId: TEAM, playerId: PLAYER, section, cursor });
const createInput = (section: 'shared' | 'coach', extra: Record<string, unknown> = {}) => ({
  teamId: TEAM,
  playerId: PLAYER,
  section,
  body: 'Worked on his two-strike approach',
  ...extra,
});
const changeInput = { teamId: TEAM, playerId: PLAYER, noteId: NOTE };

describe('listPlayerNotes', () => {
  it.each([
    ['parent', asParent],
    ['staff', asStaff],
    ['player', asPlayer],
  ])('answers not_found for the coach section when the actor is a %s, without reading it', async (_name, actAs) => {
    actAs();
    const { db, calls } = setup();
    const result = await listPlayerNotes(db, ACTOR, listInput('coach'));
    expect(result).toMatchObject({ ok: false, code: 'not_found' });
    expect(calls.filter((c) => c.table === 'player_notes')).toHaveLength(0);
  });

  it('answers not_found when the actor can not view the player', async () => {
    asOutsider();
    const { db } = setup();
    expect(await listPlayerNotes(db, ACTOR, listInput('shared'))).toMatchObject({ ok: false, code: 'not_found' });
  });

  it('lists the coach section for a coach, scoped to team, player and section', async () => {
    asCoach();
    const { db, calls } = setup({ 'player_notes.select': { data: [noteRow({ section: 'coach' })] } });
    const result = await listPlayerNotes(db, ACTOR, listInput('coach'));
    expect(result).toMatchObject({ ok: true, data: { nextCursor: null } });
    const read = calls.find((c) => c.table === 'player_notes')!;
    expect(read.filters).toMatchObject({ team_id: TEAM, player_id: PLAYER, section: 'coach' });
    expect(read.orders).toEqual(['created_at', 'id']);
  });

  it('lists the shared section for a parent', async () => {
    asParent();
    const { db } = setup({ 'player_notes.select': { data: [noteRow()] } });
    const result = await listPlayerNotes(db, ACTOR, listInput('shared'));
    expect(result).toMatchObject({ ok: true });
    if (result.ok) expect(result.data.notes[0]).toMatchObject({ id: NOTE, authorName: 'Pat Actor', canEdit: true, canDelete: true });
  });

  it('computes canEdit and canDelete per note', async () => {
    asHeadCoach();
    const { db } = setup({ 'player_notes.select': { data: [noteRow({ author_user_id: OTHER })] } });
    const result = await listPlayerNotes(db, ACTOR, listInput('shared'));
    if (!result.ok) throw new Error('expected ok');
    expect(result.data.notes[0]).toMatchObject({ canEdit: false, canDelete: true });
  });

  it('returns nextCursor when a 31st note exists, and trims the page to 30', async () => {
    asCoach();
    const rows = Array.from({ length: 31 }, (_, i) =>
      noteRow({ id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, created_at: `2026-12-01T09:${String(59 - i).padStart(2, '0')}:00+00:00` }),
    );
    const { db, calls } = setup({ 'player_notes.select': { data: rows } });
    const page = await readNotesPage(db, { ...baseAccess, isCoach: true }, TEAM, PLAYER, 'shared', undefined, ACTOR);
    expect(page.notes).toHaveLength(30);
    expect(page.nextCursor).toBe(`${rows[29].created_at}|${rows[29].id}`);
    expect(calls.find((c) => c.table === 'player_notes')!.range).toEqual([0, 30]);
  });

  it('throws when the coach section is read without coach access', async () => {
    const { db, calls } = setup();
    await expect(readNotesPage(db, baseAccess, TEAM, PLAYER, 'coach', undefined, ACTOR)).rejects.toThrow(/coach/i);
    expect(calls.filter((c) => c.table === 'player_notes')).toHaveLength(0);
  });

  it('returns a null cursor below a full page', async () => {
    asCoach();
    const { db } = setup({ 'player_notes.select': { data: [noteRow()] } });
    const page = await readNotesPage(db, { ...baseAccess, isCoach: true }, TEAM, PLAYER, 'shared', undefined, ACTOR);
    expect(page.nextCursor).toBeNull();
  });

  it('pages after a cursor with an or condition on created_at and id', async () => {
    asCoach();
    const { db, calls } = setup();
    const cursor = `2026-12-01T09:00:00+00:00|${NOTE}`;
    await listPlayerNotes(db, ACTOR, listInput('shared', cursor));
    const or = calls.find((c) => c.table === 'player_notes')!.filters.or as string;
    expect(or).toContain('created_at.lt.2026-12-01T09:00:00+00:00');
    expect(or).toContain(`id.lt.${NOTE}`);
  });

  it('refuses a malformed cursor as invalid', async () => {
    asCoach();
    const { db } = setup();
    expect(await listPlayerNotes(db, ACTOR, listInput('shared', 'garbage'))).toMatchObject({ ok: false, code: 'invalid' });
  });

  it('reports a read failure and answers failed', async () => {
    asCoach();
    const { db } = setup({ 'player_notes.select': { error: { message: 'boom' } } });
    expect(await listPlayerNotes(db, ACTOR, listInput('shared'))).toMatchObject({ ok: false, code: 'failed' });
    expect(mockReportError).toHaveBeenCalledWith('player-development.read', expect.anything(), expect.anything());
  });
});

describe('createPlayerNote', () => {
  it('lets a coach write the coach section with role coach', async () => {
    asCoach();
    const { db, calls } = setup();
    const result = await createPlayerNote(db, ACTOR, createInput('coach'));
    expect(result).toEqual({ ok: true, data: { noteId: NOTE } });
    expect(calls.find((c) => c.op === 'insert')!.payload).toMatchObject({
      team_id: TEAM,
      player_id: PLAYER,
      section: 'coach',
      author_user_id: ACTOR,
      author_role: 'coach',
      author_name: 'Pat Actor',
    });
  });

  it.each([
    ['player', asPlayer],
    ['parent', asParent],
    ['staff', asStaff],
  ])('answers not_found for the coach section when the actor is a %s, without writing', async (_n, actAs) => {
    actAs();
    const { db, calls } = setup();
    expect(await createPlayerNote(db, ACTOR, createInput('coach'))).toMatchObject({ ok: false, code: 'not_found' });
    expect(calls.some((c) => c.op === 'insert')).toBe(false);
  });

  it('lets a player write the shared section with role player', async () => {
    asPlayer();
    const { db, calls } = setup();
    expect(await createPlayerNote(db, ACTOR, createInput('shared'))).toMatchObject({ ok: true });
    expect(calls.find((c) => c.op === 'insert')!.payload).toMatchObject({ author_role: 'player' });
  });

  it('lets a parent write the shared section with role parent', async () => {
    asParent();
    const { db, calls } = setup();
    expect(await createPlayerNote(db, ACTOR, createInput('shared'))).toMatchObject({ ok: true });
    expect(calls.find((c) => c.op === 'insert')!.payload).toMatchObject({ author_role: 'parent' });
  });

  it('refuses team staff who can only read (forbidden)', async () => {
    asStaff();
    const { db, calls } = setup();
    expect(await createPlayerNote(db, ACTOR, createInput('shared'))).toMatchObject({ ok: false, code: 'forbidden' });
    expect(calls.some((c) => c.op === 'insert')).toBe(false);
  });

  it('answers not_found when the actor can not view the player', async () => {
    asOutsider();
    const { db } = setup();
    expect(await createPlayerNote(db, ACTOR, createInput('shared'))).toMatchObject({ ok: false, code: 'not_found' });
  });

  it('stores a body with line breaks unchanged', async () => {
    asCoach();
    const { db, calls } = setup();
    const body = 'Line one\nLine two\n\nLine four';
    await createPlayerNote(db, ACTOR, createInput('shared', { body }));
    expect((calls.find((c) => c.op === 'insert')!.payload as { body: string }).body).toBe(body);
  });

  it('refuses a season goal of another player (invalid)', async () => {
    asCoach();
    const { db, calls } = setup({ 'player_season_goals.select': { data: null } });
    const result = await createPlayerNote(db, ACTOR, createInput('shared', { seasonGoalId: SEASON_GOAL }));
    expect(result).toMatchObject({ ok: false, code: 'invalid' });
    expect(calls.some((c) => c.op === 'insert')).toBe(false);
    const lookup = calls.find((c) => c.table === 'player_season_goals')!;
    expect(lookup.filters).toMatchObject({ id: SEASON_GOAL, team_id: TEAM, player_id: PLAYER });
  });

  it('accepts a season goal of this player', async () => {
    asCoach();
    const { db, calls } = setup();
    expect(await createPlayerNote(db, ACTOR, createInput('shared', { seasonGoalId: SEASON_GOAL }))).toMatchObject({ ok: true });
    expect(calls.find((c) => c.op === 'insert')!.payload).toMatchObject({ season_goal_id: SEASON_GOAL });
  });

  it('refuses a personal goal of another login (invalid)', async () => {
    asCoach();
    const { db, calls } = setup({ 'player_personal_goals.select': { data: null } });
    const result = await createPlayerNote(db, ACTOR, createInput('shared', { personalGoalId: PERSONAL_GOAL }));
    expect(result).toMatchObject({ ok: false, code: 'invalid' });
    expect(calls.find((c) => c.table === 'player_personal_goals')!.filters).toMatchObject({ id: PERSONAL_GOAL, user_id: LOGIN });
  });

  it('refuses a goal that is soft-deleted (invalid): the lookups skip deleted goals', async () => {
    asCoach();
    const { db, calls } = setup({ 'player_season_goals.select': { data: null }, 'player_personal_goals.select': { data: null } });
    expect(await createPlayerNote(db, ACTOR, createInput('shared', { seasonGoalId: SEASON_GOAL }))).toMatchObject({ ok: false, code: 'invalid' });
    expect(await createPlayerNote(db, ACTOR, createInput('shared', { personalGoalId: PERSONAL_GOAL }))).toMatchObject({ ok: false, code: 'invalid' });
    expect(calls.find((c) => c.table === 'player_season_goals')!.filters).toMatchObject({ 'deleted_at is': null });
    expect(calls.find((c) => c.table === 'player_personal_goals')!.filters).toMatchObject({ 'deleted_at is': null });
    expect(calls.some((c) => c.op === 'insert')).toBe(false);
  });

  it('refuses a personal goal when the player has no login (invalid)', async () => {
    asCoach();
    mockAccess.mockResolvedValue({ ...baseAccess, isCoach: true, playerUserId: null });
    const { db } = setup();
    const result = await createPlayerNote(db, ACTOR, createInput('shared', { personalGoalId: PERSONAL_GOAL }));
    expect(result).toMatchObject({ ok: false, code: 'invalid' });
  });

  it('reports an insert failure without the note body', async () => {
    asCoach();
    const { db } = setup({ 'player_notes.insert': { error: { message: 'boom' } } });
    expect(await createPlayerNote(db, ACTOR, createInput('shared', { body: 'SECRET TEXT' }))).toMatchObject({ ok: false, code: 'failed' });
    expect(JSON.stringify(mockReportError.mock.calls)).not.toContain('SECRET TEXT');
  });
});

describe('updatePlayerNote', () => {
  const input = { ...changeInput, expectedUpdatedAt: UPDATED, body: 'Edited' };

  it('lets the author edit, guarded on updated_at', async () => {
    asCoach();
    const { db, calls } = setup({ 'player_notes.select': { data: noteRow() } });
    expect(await updatePlayerNote(db, ACTOR, input)).toEqual({ ok: true, data: { noteId: NOTE } });
    const update = calls.find((c) => c.op === 'update')!;
    expect(update.payload).toEqual({ body: 'Edited' });
    expect(update.filters).toMatchObject({ id: NOTE, team_id: TEAM, player_id: PLAYER, updated_at: UPDATED });
  });

  it('refuses a non-author (forbidden), even a head coach', async () => {
    asHeadCoach();
    const { db, calls } = setup({ 'player_notes.select': { data: noteRow({ author_user_id: OTHER }) } });
    expect(await updatePlayerNote(db, ACTOR, input)).toMatchObject({ ok: false, code: 'forbidden' });
    expect(calls.some((c) => c.op === 'update')).toBe(false);
  });

  it('answers not_found for a coach-section note when the actor is not a coach', async () => {
    asPlayer();
    const { db } = setup({ 'player_notes.select': { data: noteRow({ section: 'coach', author_user_id: ACTOR }) } });
    expect(await updatePlayerNote(db, ACTOR, input)).toMatchObject({ ok: false, code: 'not_found' });
  });

  it('answers not_found when the note is missing', async () => {
    asCoach();
    const { db } = setup({ 'player_notes.select': { data: null } });
    expect(await updatePlayerNote(db, ACTOR, input)).toMatchObject({ ok: false, code: 'not_found' });
  });

  it('answers conflict when the note changed since it was opened', async () => {
    asCoach();
    const { db } = setup({ 'player_notes.select': { data: noteRow({ updated_at: '2026-12-02T10:00:00+00:00' }) } });
    expect(await updatePlayerNote(db, ACTOR, input)).toMatchObject({ ok: false, code: 'conflict', error: STALE_EDIT_MESSAGE });
  });

  it('answers conflict when the guarded update matches no row', async () => {
    asCoach();
    const { db } = setup({ 'player_notes.select': { data: noteRow() }, 'player_notes.update': { data: null } });
    expect(await updatePlayerNote(db, ACTOR, input)).toMatchObject({ ok: false, code: 'conflict', error: STALE_EDIT_MESSAGE });
  });
});

describe('deletePlayerNote', () => {
  it("lets a head coach delete a player's note", async () => {
    asHeadCoach();
    const { db, calls } = setup({ 'player_notes.select': { data: noteRow({ author_user_id: OTHER, author_role: 'player' }) } });
    expect(await deletePlayerNote(db, ACTOR, changeInput)).toEqual({ ok: true, data: { noteId: NOTE } });
    expect(calls.find((c) => c.op === 'delete')!.filters).toMatchObject({ id: NOTE, team_id: TEAM, player_id: PLAYER });
  });

  it("refuses an assistant coach deleting a player's note (forbidden)", async () => {
    asCoach();
    const { db, calls } = setup({ 'player_notes.select': { data: noteRow({ author_user_id: OTHER, author_role: 'player' }) } });
    expect(await deletePlayerNote(db, ACTOR, changeInput)).toMatchObject({ ok: false, code: 'forbidden' });
    expect(calls.some((c) => c.op === 'delete')).toBe(false);
  });

  it('lets the author delete their own note', async () => {
    asParent();
    const { db } = setup({ 'player_notes.select': { data: noteRow({ author_user_id: ACTOR, author_role: 'parent' }) } });
    expect(await deletePlayerNote(db, ACTOR, changeInput)).toMatchObject({ ok: true });
  });

  it('answers not_found for a coach-section note when the actor is not a coach', async () => {
    asParent();
    const { db, calls } = setup({ 'player_notes.select': { data: noteRow({ section: 'coach' }) } });
    expect(await deletePlayerNote(db, ACTOR, changeInput)).toMatchObject({ ok: false, code: 'not_found' });
    expect(calls.some((c) => c.op === 'delete')).toBe(false);
  });
});

describe('plan gate (goals & notes)', () => {
  const refusal = { ok: false, code: 'forbidden', error: "This team's plan doesn't include Goals & notes." } as const;

  it('refuses a coach every note read and write when the team lacks goals and notes, touching no note', async () => {
    asCoach();
    mockPlanRefusal.mockResolvedValue(refusal);
    const { db, calls } = setup({ 'player_notes.select': { data: noteRow() } });
    expect(await listPlayerNotes(db, ACTOR, listInput('coach'))).toEqual(refusal);
    expect(await createPlayerNote(db, ACTOR, createInput('shared'))).toEqual(refusal);
    expect(await updatePlayerNote(db, ACTOR, { ...changeInput, expectedUpdatedAt: UPDATED, body: 'x' })).toEqual(refusal);
    expect(await deletePlayerNote(db, ACTOR, changeInput)).toEqual(refusal);
    expect(mockPlanRefusal).toHaveBeenCalledWith(db, TEAM);
    expect(calls.filter((c) => c.table === 'player_notes')).toHaveLength(0);
  });

  it('keeps not_found for a stranger and for a non-coach asking for coach notes, without checking the plan', async () => {
    mockPlanRefusal.mockResolvedValue(refusal);
    asOutsider();
    const { db } = setup();
    expect(await listPlayerNotes(db, ACTOR, listInput('shared'))).toMatchObject({ code: 'not_found' });
    asParent();
    expect(await listPlayerNotes(db, ACTOR, listInput('coach'))).toMatchObject({ code: 'not_found' });
    expect(await createPlayerNote(db, ACTOR, createInput('coach'))).toMatchObject({ code: 'not_found' });
    expect(mockPlanRefusal).not.toHaveBeenCalled();
  });
});
