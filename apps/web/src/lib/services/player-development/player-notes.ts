import type { SupabaseClient } from '@supabase/supabase-js';
import {
  NOTES_PAGE_SIZE,
  createNoteSchema,
  deleteNoteSchema,
  listNotesSchema,
  updateNoteSchema,
  type NotesPage,
  type PlayerNote,
} from '@baseball/shared';
import { reportError } from '@/lib/errors/report-error';
import { invalidInput, serviceError, serviceOk, type ServiceResult } from '../result';
import { STALE_EDIT_MESSAGE } from './messages';
import { developmentPlanRefusal, loadDevelopmentAccess, type DevelopmentAccess } from './authorize';

type Section = 'shared' | 'coach';
type NoteResult = ServiceResult<{ noteId: string }>;

interface NoteRow {
  id: string;
  section: Section;
  body: string;
  season_goal_id: string | null;
  personal_goal_id: string | null;
  author_user_id: string | null;
  author_role: string | null;
  author_name: string | null;
  created_at: string;
  updated_at: string;
}

interface Scope {
  teamId: string;
  playerId: string;
}

const NOTE_COLUMNS =
  'id, section, body, season_goal_id, personal_goal_id, author_user_id, author_role, author_name, created_at, updated_at';

/** `${createdAt}|${id}`: an ISO timestamp and a uuid, nothing that could alter the filter built from it. */
const CURSOR_PATTERN =
  /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2}))\|([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

/** Reports a failure by ids only, never the note body, and answers `failed`. */
function failed(scope: Scope, actorUserId: string, error: unknown, step: string, area = 'player-development.write') {
  reportError(area, error, { teamId: scope.teamId, userId: actorUserId, details: { playerId: scope.playerId, step } });
  return serviceError('failed', 'Could not save the note. Try again.');
}

const canEditNote = (note: NoteRow, actorUserId: string) => note.author_user_id === actorUserId;
const canDeleteNote = (note: NoteRow, access: DevelopmentAccess, actorUserId: string) =>
  canEditNote(note, actorUserId) || access.canDeleteAnyNote;

function toNote(row: NoteRow, access: DevelopmentAccess, actorUserId: string): PlayerNote {
  return {
    id: row.id,
    section: row.section,
    body: row.body,
    authorName: row.author_name,
    authorRole: row.author_role,
    seasonGoalId: row.season_goal_id,
    personalGoalId: row.personal_goal_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    canEdit: canEditNote(row, actorUserId),
    canDelete: canDeleteNote(row, access, actorUserId),
  };
}

/**
 * One page of a note thread, newest first. The caller has already checked `access` for this section
 * (the coach section needs `isCoach`); this throws on a database error so the caller can report it.
 */
export async function readNotesPage(
  db: SupabaseClient,
  access: DevelopmentAccess,
  teamId: string,
  playerId: string,
  section: Section,
  cursor: string | undefined,
  actorUserId: string,
): Promise<NotesPage> {
  if (section === 'coach' && !access.isCoach) throw new Error('coach notes need coach access');
  let query = db
    .from('player_notes')
    .select(NOTE_COLUMNS)
    .eq('team_id', teamId)
    .eq('player_id', playerId)
    .eq('section', section);
  if (cursor) {
    const match = CURSOR_PATTERN.exec(cursor);
    if (!match) throw new Error('invalid notes cursor');
    const [, createdAt, id] = match;
    query = query.or(`created_at.lt.${createdAt},and(created_at.eq.${createdAt},id.lt.${id})`);
  }
  const { data, error } = await query
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .range(0, NOTES_PAGE_SIZE);
  if (error) throw error;

  const rows = (data ?? []) as NoteRow[];
  const page = rows.slice(0, NOTES_PAGE_SIZE);
  const last = page[page.length - 1];
  return {
    notes: page.map((row) => toNote(row, access, actorUserId)),
    nextCursor: rows.length > NOTES_PAGE_SIZE && last ? `${last.created_at}|${last.id}` : null,
  };
}

export async function listPlayerNotes(
  db: SupabaseClient,
  actorUserId: string,
  input: unknown,
): Promise<ServiceResult<NotesPage>> {
  const parsed = listNotesSchema.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  const { teamId, playerId, section, cursor } = parsed.data;
  if (cursor && !CURSOR_PATTERN.test(cursor)) return serviceError('invalid', 'The page cursor is not valid.');

  const access = await loadDevelopmentAccess(db, teamId, playerId, actorUserId);
  if (!access.canView || (section === 'coach' && !access.isCoach)) {
    return serviceError('not_found', 'Player not found.');
  }
  const planRefusal = await developmentPlanRefusal(db, teamId);
  if (planRefusal) return planRefusal;

  try {
    return serviceOk(await readNotesPage(db, access, teamId, playerId, section, cursor, actorUserId));
  } catch (error) {
    reportError('player-development.read', error, { teamId, userId: actorUserId, details: { playerId, section } });
    return serviceError('failed', 'Could not load notes. Try again.');
  }
}

/** `coach`, else `player`, else `parent`; null for anyone who may only read. */
function authorRoleFor(access: DevelopmentAccess): 'coach' | 'player' | 'parent' | null {
  if (access.isCoach) return 'coach';
  if (access.isPlayer) return 'player';
  if (access.isParent) return 'parent';
  return null;
}

/** True when the goal exists, not deleted, for this player: a season goal on this team and player, a personal goal of their login. */
async function goalBelongsToPlayer(
  db: SupabaseClient,
  access: DevelopmentAccess,
  scope: Scope,
  goal: { seasonGoalId?: string | null; personalGoalId?: string | null },
): Promise<{ ok: true; valid: boolean } | { ok: false; error: unknown; step: string }> {
  if (goal.seasonGoalId) {
    const { data, error } = await db
      .from('player_season_goals')
      .select('id')
      .eq('id', goal.seasonGoalId)
      .eq('team_id', scope.teamId)
      .eq('player_id', scope.playerId)
      .is('deleted_at', null)
      .maybeSingle();
    if (error) return { ok: false, error, step: 'season goal lookup' };
    return { ok: true, valid: Boolean(data) };
  }
  if (goal.personalGoalId) {
    if (!access.playerUserId) return { ok: true, valid: false };
    const { data, error } = await db
      .from('player_personal_goals')
      .select('id')
      .eq('id', goal.personalGoalId)
      .eq('user_id', access.playerUserId)
      .is('deleted_at', null)
      .maybeSingle();
    if (error) return { ok: false, error, step: 'personal goal lookup' };
    return { ok: true, valid: Boolean(data) };
  }
  return { ok: true, valid: true };
}

export async function createPlayerNote(db: SupabaseClient, actorUserId: string, input: unknown): Promise<NoteResult> {
  const parsed = createNoteSchema.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  const { teamId, playerId, section, body, seasonGoalId, personalGoalId } = parsed.data;
  const scope = { teamId, playerId };

  const access = await loadDevelopmentAccess(db, teamId, playerId, actorUserId);
  if (!access.canView) return serviceError('not_found', 'Player not found.');
  const authorRole = authorRoleFor(access);
  if (section === 'coach' && authorRole !== 'coach') return serviceError('not_found', 'Player not found.');
  const planRefusal = await developmentPlanRefusal(db, teamId);
  if (planRefusal) return planRefusal;
  if (!authorRole) return serviceError('forbidden', 'You can not add notes for this player.');

  const goal = await goalBelongsToPlayer(db, access, scope, { seasonGoalId, personalGoalId });
  if (!goal.ok) return failed(scope, actorUserId, goal.error, goal.step);
  if (!goal.valid) return serviceError('invalid', 'That goal does not belong to this player.');

  const { data: inserted, error } = await db
    .from('player_notes')
    .insert({
      team_id: teamId,
      player_id: playerId,
      section,
      body,
      season_goal_id: seasonGoalId ?? null,
      personal_goal_id: personalGoalId ?? null,
      author_user_id: actorUserId,
      author_role: authorRole,
      author_name: access.actorName,
    })
    .select('id')
    .single();
  if (error || !inserted) return failed(scope, actorUserId, error ?? new Error('no row returned'), 'insert');
  return serviceOk({ noteId: (inserted as { id: string }).id });
}

type Loaded =
  | { ok: true; access: DevelopmentAccess; note: NoteRow }
  | { ok: false; result: NoteResult };

/**
 * The access check and the note lookup (scoped to this team and player) every change starts with. A note of
 * the coach section answers `not_found` to anyone who is not a coach, the same as a missing note.
 */
async function loadNoteForChange(
  db: SupabaseClient,
  actorUserId: string,
  scope: Scope & { noteId: string },
): Promise<Loaded> {
  const access = await loadDevelopmentAccess(db, scope.teamId, scope.playerId, actorUserId);
  if (!access.canView) return { ok: false, result: serviceError('not_found', 'Player not found.') };
  const planRefusal = await developmentPlanRefusal(db, scope.teamId);
  if (planRefusal) return { ok: false, result: planRefusal };

  const { data, error } = await db
    .from('player_notes')
    .select(NOTE_COLUMNS)
    .eq('id', scope.noteId)
    .eq('team_id', scope.teamId)
    .eq('player_id', scope.playerId)
    .maybeSingle();
  if (error) return { ok: false, result: failed(scope, actorUserId, error, 'note lookup') };
  const note = data as NoteRow | null;
  if (!note || (note.section === 'coach' && !access.isCoach)) {
    return { ok: false, result: serviceError('not_found', 'Note not found.') };
  }
  return { ok: true, access, note };
}

export async function updatePlayerNote(db: SupabaseClient, actorUserId: string, input: unknown): Promise<NoteResult> {
  const parsed = updateNoteSchema.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  const { teamId, playerId, noteId, expectedUpdatedAt, body } = parsed.data;
  const scope = { teamId, playerId };

  const loaded = await loadNoteForChange(db, actorUserId, { ...scope, noteId });
  if (!loaded.ok) return loaded.result;
  const { note } = loaded;

  if (!canEditNote(note, actorUserId)) return serviceError('forbidden', 'Only the author can edit a note.');
  if (Date.parse(note.updated_at) !== Date.parse(expectedUpdatedAt)) {
    return serviceError('conflict', STALE_EDIT_MESSAGE);
  }

  const { data: updated, error } = await db
    .from('player_notes')
    .update({ body })
    .eq('id', noteId)
    .eq('team_id', teamId)
    .eq('player_id', playerId)
    .eq('updated_at', note.updated_at)
    .select('id')
    .maybeSingle();
  if (error) return failed(scope, actorUserId, error, 'update');
  if (!updated) return serviceError('conflict', STALE_EDIT_MESSAGE);
  return serviceOk({ noteId });
}

export async function deletePlayerNote(db: SupabaseClient, actorUserId: string, input: unknown): Promise<NoteResult> {
  const parsed = deleteNoteSchema.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  const { teamId, playerId, noteId } = parsed.data;
  const scope = { teamId, playerId };

  const loaded = await loadNoteForChange(db, actorUserId, { ...scope, noteId });
  if (!loaded.ok) return loaded.result;
  if (!canDeleteNote(loaded.note, loaded.access, actorUserId)) {
    return serviceError('forbidden', 'You can not delete this note.');
  }

  const { error } = await db
    .from('player_notes')
    .delete()
    .eq('id', noteId)
    .eq('team_id', teamId)
    .eq('player_id', playerId);
  if (error) return failed(scope, actorUserId, error, 'delete');
  return serviceOk({ noteId });
}
