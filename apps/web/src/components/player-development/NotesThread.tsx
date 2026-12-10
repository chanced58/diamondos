'use client';

import type { JSX } from 'react';
import { useEffect, useId, useState } from 'react';
import { NOTE_MAX_LENGTH, formatDate, type NotesPage, type PlayerNote } from '@baseball/shared';
import {
  createNoteAction,
  deleteNoteAction,
  listNotesAction,
  updateNoteAction,
} from '@/app/(app)/teams/[teamId]/roster/[playerId]/development-actions';
import { useUndo } from './use-undo';
import type { ServiceResult } from '@/lib/services/result';
import { BUTTON, FIELD, GENERIC_ERROR, LINK_BUTTON, PRIMARY_BUTTON, attempt, errorOf } from './ui';

/** A goal a note can be about. `value` is `season:<id>` or `personal:<id>`. */
export interface AboutOption {
  value: string;
  label: string;
}

interface Props {
  teamId: string;
  playerId: string;
  section: 'shared' | 'coach';
  page: NotesPage;
  canPost: boolean;
  goals: AboutOption[];
  onChanged: () => Promise<void>;
}

const ROLE_LABELS: Record<string, string> = { coach: 'Coach', player: 'Player', parent: 'Parent' };

function aboutIds(value: string): { seasonGoalId: string | null; personalGoalId: string | null } {
  const [kind, id] = value.split(':');
  if (!id) return { seasonGoalId: null, personalGoalId: null };
  return kind === 'season' ? { seasonGoalId: id, personalGoalId: null } : { seasonGoalId: null, personalGoalId: id };
}

export function NotesThread({ teamId, playerId, section, page, canPost, goals, onChanged }: Props): JSX.Element {
  const id = useId();
  const isCoachSection = section === 'coach';
  const [extra, setExtra] = useState<{ notes: PlayerNote[]; nextCursor: string | null } | null>(null);
  const [body, setBody] = useState('');
  const [about, setAbout] = useState('');
  const [posting, setPosting] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editBody, setEditBody] = useState('');
  const [error, setError] = useState<string | null>(null);
  const { offerUndo, notice } = useUndo();

  // A refreshed first page replaces anything loaded after it.
  useEffect(() => setExtra(null), [page]);

  const notes = [...page.notes, ...(extra?.notes ?? [])];
  const nextCursor = extra ? extra.nextCursor : page.nextCursor;
  const aboutLabel = (note: PlayerNote): string | null => {
    const key = note.seasonGoalId ? `season:${note.seasonGoalId}` : note.personalGoalId ? `personal:${note.personalGoalId}` : null;
    return key ? goals.find((goal) => goal.value === key)?.label ?? null : null;
  };

  const create = (text: string, goalIds: { seasonGoalId: string | null; personalGoalId: string | null }) =>
    attempt(() => createNoteAction({ teamId, playerId, section, body: text, ...goalIds }));
  /** The create's whole result (its code included); a thrown action reads as `failed`. */
  const createResult = async (
    text: string,
    goalIds: { seasonGoalId: string | null; personalGoalId: string | null },
  ): Promise<ServiceResult<unknown>> => {
    try {
      return await createNoteAction({ teamId, playerId, section, body: text, ...goalIds });
    } catch {
      return { ok: false, code: 'failed', error: GENERIC_ERROR };
    }
  };

  async function post(event: React.FormEvent) {
    event.preventDefault();
    setPosting(true);
    setError(null);
    const message = await create(body, aboutIds(about));
    setPosting(false);
    if (message) {
      setError(message);
      return;
    }
    setBody('');
    setAbout('');
    await onChanged();
  }

  async function loadMore() {
    if (!nextCursor) return;
    setLoadingMore(true);
    setError(null);
    try {
      const result = await listNotesAction({ teamId, playerId, section, cursor: nextCursor });
      if (!result.ok) setError(result.error);
      else setExtra({ notes: [...(extra?.notes ?? []), ...result.data.notes], nextCursor: result.data.nextCursor });
    } catch {
      setError(GENERIC_ERROR);
    }
    setLoadingMore(false);
  }

  async function saveEdit(note: PlayerNote) {
    setError(null);
    const message = await attempt(() =>
      updateNoteAction({ teamId, playerId, noteId: note.id, expectedUpdatedAt: note.updatedAt, body: editBody }),
    );
    if (message) {
      setError(message);
      return;
    }
    setEditingId(null);
    await onChanged();
  }

  async function remove(note: PlayerNote) {
    // Undo posts the note again as whoever clicks it, so it's offered only on the deleter's own note;
    // anyone else's (a head coach moderating) is confirmed first instead.
    const undoable = note.canEdit;
    if (!undoable && !window.confirm('Delete this note? This can’t be undone.')) return;
    setError(null);
    const message = await attempt(() => deleteNoteAction({ teamId, playerId, noteId: note.id }));
    if (message) {
      setError(message);
      return;
    }
    await onChanged();
    if (!undoable) return;
    offerUndo({
      label: 'Note deleted.',
      restore: async () => {
        // Post it again on its goal. A note can still point at a goal deleted since (kept for that goal's Undo),
        // which a new note can't link to: only then, when the post answers invalid, post it unattached.
        const linked = await createResult(note.body, { seasonGoalId: note.seasonGoalId, personalGoalId: note.personalGoalId });
        const onGoal = Boolean(note.seasonGoalId || note.personalGoalId);
        const failure =
          !linked.ok && linked.code === 'invalid' && onGoal
            ? await create(note.body, { seasonGoalId: null, personalGoalId: null })
            : errorOf(linked);
        if (!failure) await onChanged();
        return failure;
      },
    });
  }

  const surface = isCoachSection ? 'bg-amber-50 border-amber-200' : 'bg-white border-gray-200';
  const title = isCoachSection ? 'Coach notes · only coaches see this' : 'Player section';

  return (
    <section className={`${surface} border rounded-xl p-4`} aria-label={title}>
      <h3 className="text-sm font-semibold text-gray-900 mb-2 flex items-center gap-1.5">
        {isCoachSection && (
          <svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4 text-amber-600" fill="currentColor">
            <path fillRule="evenodd" d="M10 2a4 4 0 00-4 4v2H5a1 1 0 00-1 1v8a1 1 0 001 1h10a1 1 0 001-1V9a1 1 0 00-1-1h-1V6a4 4 0 00-4-4zm2 6V6a2 2 0 10-4 0v2h4z" clipRule="evenodd" />
          </svg>
        )}
        {title}
      </h3>

      {canPost && (
        <form onSubmit={post} className="mb-3 space-y-2">
          <label htmlFor={`${id}-body`} className="sr-only">{isCoachSection ? 'Write a coach note' : 'Write a note'}</label>
          <textarea
            id={`${id}-body`}
            className={FIELD}
            rows={3}
            maxLength={NOTE_MAX_LENGTH}
            placeholder={isCoachSection ? 'Write a note for coaches' : 'Write a note'}
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
          <div className="flex items-center justify-between gap-2">
            {!isCoachSection && goals.length > 0 ? (
              <>
                <label htmlFor={`${id}-about`} className="sr-only">About a goal</label>
                <select id={`${id}-about`} className={`${FIELD} max-w-[60%]`} value={about} onChange={(e) => setAbout(e.target.value)}>
                  <option value="">About: no goal</option>
                  {goals.map((goal) => <option key={goal.value} value={goal.value}>{goal.label}</option>)}
                </select>
              </>
            ) : <span />}
            <button type="submit" className={PRIMARY_BUTTON} disabled={posting || body.trim() === ''}>{posting ? 'Posting…' : 'Post'}</button>
          </div>
        </form>
      )}

      {notes.length === 0 && <p className="text-sm text-gray-500">No notes yet.</p>}

      <ul className="space-y-3">
        {notes.map((note) => {
          const goalLabel = aboutLabel(note);
          return (
            <li key={note.id} className="border-t border-gray-100 pt-2 first:border-0 first:pt-0">
              <p className="text-xs text-gray-500">
                {note.authorName ?? 'Former member'}
                {note.authorRole ? ` · ${ROLE_LABELS[note.authorRole] ?? note.authorRole}` : ''}
                {' · '}
                <time dateTime={note.createdAt} suppressHydrationWarning>{formatDate(note.createdAt)}</time>
                {note.updatedAt !== note.createdAt ? ' · edited' : ''}
              </p>
              {editingId === note.id ? (
                <div className="mt-1 space-y-2">
                  <textarea aria-label="Edit note" className={FIELD} rows={3} maxLength={NOTE_MAX_LENGTH} value={editBody} onChange={(e) => setEditBody(e.target.value)} />
                  <div className="flex gap-2">
                    <button type="button" className={PRIMARY_BUTTON} disabled={editBody.trim() === ''} onClick={() => saveEdit(note)}>Save</button>
                    <button type="button" className={BUTTON} onClick={() => setEditingId(null)}>Cancel</button>
                  </div>
                </div>
              ) : (
                <>
                  <p className="mt-0.5 text-sm text-gray-800 whitespace-pre-line break-words">
                    {note.body}
                    {goalLabel && <span className="text-xs text-gray-500">{` (on: ${goalLabel})`}</span>}
                  </p>
                  {(note.canEdit || note.canDelete) && (
                    <div className="mt-1 flex gap-3">
                      {note.canEdit && <button type="button" className={LINK_BUTTON} onClick={() => { setEditingId(note.id); setEditBody(note.body); }}>Edit</button>}
                      {note.canDelete && <button type="button" className={LINK_BUTTON} onClick={() => remove(note)}>Delete</button>}
                    </div>
                  )}
                </>
              )}
            </li>
          );
        })}
      </ul>

      {nextCursor && (
        <button type="button" className={`${LINK_BUTTON} mt-3`} disabled={loadingMore} onClick={loadMore}>
          {loadingMore ? 'Loading…' : 'Load more'}
        </button>
      )}
      {error && <p role="alert" className="mt-2 text-sm text-red-600">{error}</p>}
      {notice && <div className="mt-2">{notice}</div>}
    </section>
  );
}
