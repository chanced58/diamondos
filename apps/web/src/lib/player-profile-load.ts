import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { listHighlights, listPhotos } from '@baseball/database';
import type { PlayerHighlightVideo, PlayerProfile, PlayerProfilePhoto } from '@baseball/shared';
import { reportError } from '@/lib/errors/report-error';
import { getPlayerPro, type PlayerProStatus } from '@/lib/player-pro';

export interface RecruitingProfileForEditor {
  profile: PlayerProfile | null;
  highlights: PlayerHighlightVideo[];
  photos: PlayerProfilePhoto[];
  proStatus: PlayerProStatus;
  /** The owner's name from their account ('' when unset). */
  firstName: string;
  lastName: string;
  /** Who made the last profile write and when, only when that was someone other than the owner. */
  lastEditedBy: { name: string; at: string } | null;
}

const FALLBACK_EDITOR_NAME = 'A parent';

function fail(what: string, error: { message?: string }): never {
  throw new Error(`recruiting profile load: ${what} failed: ${error.message ?? 'unknown error'}`);
}

async function loadName(db: SupabaseClient, userId: string): Promise<{ firstName: string; lastName: string }> {
  const { data, error } = await db.from('user_profiles').select('first_name, last_name').eq('id', userId).maybeSingle();
  if (error) fail('name lookup', error);
  const row = data as { first_name: string | null; last_name: string | null } | null;
  return { firstName: row?.first_name?.trim() ?? '', lastName: row?.last_name?.trim() ?? '' };
}

async function readLastEditedBy(db: SupabaseClient, ownerUserId: string): Promise<RecruitingProfileForEditor['lastEditedBy']> {
  const { data, error } = await db
    .from('player_profiles')
    .select('updated_by, updated_at')
    .eq('user_id', ownerUserId)
    .maybeSingle();
  if (error) fail('last editor lookup', error);
  const row = data as { updated_by: string | null; updated_at: string } | null;
  if (!row?.updated_by || row.updated_by === ownerUserId) return null;

  const editor = await loadName(db, row.updated_by);
  const name = [editor.firstName, editor.lastName].filter(Boolean).join(' ');
  return { name: name || FALLBACK_EDITOR_NAME, at: row.updated_at };
}

/** The "Last edited by" line is a nicety: a failed read is reported and leaves it out, never the page. */
async function loadLastEditedBy(db: SupabaseClient, ownerUserId: string): Promise<RecruitingProfileForEditor['lastEditedBy']> {
  try {
    return await readLastEditedBy(db, ownerUserId);
  } catch (error) {
    reportError('player-profile.load', error, { userId: ownerUserId, details: { what: 'last editor' } });
    return null;
  }
}

/**
 * Everything the recruiting page editor shows for the login `ownerUserId`, read with the service role
 * (`db`), for `/players/me` and the parent page `/players/profile/[userId]` alike. The caller must have
 * authorized the viewer first (`canEditRecruitingProfile`); this reads whatever it is asked for.
 * `readStatus` lets a caller that must tell an outage from "no profile" pass a reader that throws.
 */
export async function loadRecruitingProfileForEditor(
  db: SupabaseClient,
  ownerUserId: string,
  readStatus: (ownerUserId: string) => Promise<PlayerProStatus> = getPlayerPro,
): Promise<RecruitingProfileForEditor> {
  const [proStatus, owner] = await Promise.all([readStatus(ownerUserId), loadName(db, ownerUserId)]);
  const { profile } = proStatus;
  if (!profile) {
    return { profile: null, highlights: [], photos: [], proStatus, ...owner, lastEditedBy: null };
  }

  const [highlights, photos, lastEditedBy] = await Promise.all([
    listHighlights(db, ownerUserId),
    listPhotos(db, ownerUserId),
    loadLastEditedBy(db, ownerUserId),
  ]);
  return { profile, highlights, photos, proStatus, ...owner, lastEditedBy };
}
