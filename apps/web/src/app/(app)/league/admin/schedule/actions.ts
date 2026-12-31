'use server';

import { revalidatePath } from 'next/cache';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/stateless-client';
import { createServerClient } from '@/lib/supabase/server';
import {
  discardScheduleDraft,
  generateScheduleDraft,
  publishScheduleDraft,
  removeDraftGame,
  saveDraftGame,
} from '@/lib/services/league-schedule/schedule-drafts';
import type { ServiceErrorCode, ServiceResult } from '@/lib/services/result';

// Thin wrappers over lib/services/league-schedule; each returns an error
// message and the service's code, or the service's data on success.

export type ActionResult<T> =
  | { ok: true; data: T }
  | {
      ok: false;
      error: string;
      code?: ServiceErrorCode;
      /** The publish's answer was lost: the games may exist (the pages were revalidated). */
      outcomeUnknown?: true;
    };

const PAGE = '/league/admin/schedule';
const GAMES_PAGE = '/league/admin/games';

async function run<T>(
  action: (db: SupabaseClient, userId: string) => Promise<ServiceResult<T>>,
  paths: string[],
  outcomeUnknownOn: ServiceErrorCode[] = [],
): Promise<ActionResult<T>> {
  const auth = createServerClient();
  const {
    data: { user },
  } = await auth.auth.getUser();
  if (!user) return { ok: false, error: 'Not authenticated — please log in again.' };

  const db = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  );
  const result = await action(db, user.id);
  if (!result.ok) {
    // A failed draft action may mean the draft changed under the admin, or (a lost answer) that
    // the write or a publish's games went in after all, so the page is reloaded either way.
    for (const path of paths) revalidatePath(path);
    if (!outcomeUnknownOn.includes(result.code)) {
      return { ok: false, error: result.error, code: result.code };
    }
    return { ok: false, error: result.error, code: result.code, outcomeUnknown: true };
  }

  for (const path of paths) revalidatePath(path);
  return { ok: true, data: result.data };
}

export async function generateScheduleDraftAction(
  input: unknown,
): Promise<ActionResult<{ draftId: string }>> {
  return run((db, userId) => generateScheduleDraft(db, userId, input), [PAGE]);
}

export async function saveDraftGameAction(
  input: unknown,
): Promise<ActionResult<{ draftGameId: string }>> {
  return run((db, userId) => saveDraftGame(db, userId, input), [PAGE]);
}

export async function removeDraftGameAction(input: unknown): Promise<ActionResult<null>> {
  return run((db, userId) => removeDraftGame(db, userId, input), [PAGE]);
}

export async function discardScheduleDraftAction(input: unknown): Promise<ActionResult<null>> {
  return run((db, userId) => discardScheduleDraft(db, userId, input), [PAGE]);
}

export async function publishScheduleDraftAction(
  input: unknown,
): Promise<ActionResult<{ gamesCreated: number }>> {
  // `unavailable` is a publish whose answer was lost (PUBLISH_OUTCOME_UNKNOWN).
  return run(
    (db, userId) => publishScheduleDraft(db, userId, input),
    [PAGE, GAMES_PAGE],
    ['unavailable'],
  );
}
