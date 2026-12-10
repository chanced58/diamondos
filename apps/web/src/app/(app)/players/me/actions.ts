'use server';

import { revalidatePath } from 'next/cache';
import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';
import { z } from 'zod';
import { createServerClient } from '@/lib/supabase/server';
import { HANDLE_REGEX, type VideoProvider } from '@baseball/shared';
import {
  upsertProfile,
  addHighlight,
  deleteHighlight,
  addPhoto,
  deletePhoto,
  isHandleAvailable,
  type PlayerProfileUpdate,
} from '@baseball/database';
import { getPlayerPro, PLAYER_MEDIA_BUCKET } from '@/lib/player-pro';
import { createRecruitingProfile } from '@/lib/player-profile-create';
import { canEditRecruitingProfile } from '@/lib/player-profile-access';

const ALLOWED_IMAGE_EXTENSIONS: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
};

function safeImageFileMeta(file: File): { ext: string; contentType: string } | null {
  const rawExt = file.name.split('.').pop()?.toLowerCase() ?? '';
  const contentType = ALLOWED_IMAGE_EXTENSIONS[rawExt];
  if (!contentType) return null;
  const ext = rawExt === 'jpeg' ? 'jpg' : rawExt;
  return { ext, contentType };
}

type ActionResult = { error: string } | { ok: true };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DbClient = SupabaseClient<any>;
type UserCtx = { user: User; db: DbClient };

async function requireUser(): Promise<{ error: string } | UserCtx> {
  const auth = createServerClient();
  const { data: { user } } = await auth.auth.getUser();
  if (!user) return { error: 'Not authenticated — please sign in.' };

  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceKey) return { error: 'Server is not configured.' };
  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, serviceKey);
  return { user, db };
}

const CANNOT_EDIT = "You can't edit this profile.";
const ownerUserIdSchema = z.string().uuid();

/** The signed-in editor (`actorUserId`) and the login whose profile they edit (`ownerUserId`). */
type EditorCtx = { actorUserId: string; ownerUserId: string; db: DbClient };

/**
 * The signed-in user and whose recruiting profile they act on: `requestedOwner` (the form's `ownerUserId`
 * or an action's argument) when given, else their own. Only the owner or a linked parent passes
 * (`canEditRecruitingProfile`); anyone else gets CANNOT_EDIT before any write or storage call.
 */
async function requireEditor(requestedOwner: unknown): Promise<{ error: string } | EditorCtx> {
  const ctx = await requireUser();
  if ('error' in ctx) return ctx;
  const { user, db } = ctx;

  // Lower-cased so the storage folder is always the id as Postgres prints it.
  const requested = typeof requestedOwner === 'string' ? requestedOwner.trim().toLowerCase() : '';
  const ownerUserId = requested === '' ? user.id : requested;
  if (!ownerUserIdSchema.safeParse(ownerUserId).success) return { error: CANNOT_EDIT };

  try {
    if (!(await canEditRecruitingProfile(db, user.id, ownerUserId))) return { error: CANNOT_EDIT };
  } catch (err) {
    console.error(`[players/me] profile access check failed actor=${user.id} owner=${ownerUserId}:`, err);
    return { error: 'Could not check your access. Please try again.' };
  }
  return { actorUserId: user.id, ownerUserId, db };
}

/** The owner's editor (theirs or a parent's) and the public page. */
function revalidateProfilePages(): void {
  revalidatePath('/players/me');
  revalidatePath('/players/profile/[userId]', 'page');
  revalidatePath('/p/[handle]', 'page');
}

function parseNullableInt(raw: FormDataEntryValue | null): number | null | undefined {
  if (raw === null) return undefined;
  const trimmed = String(raw).trim();
  if (trimmed === '') return null;
  const n = Number(trimmed);
  return Number.isFinite(n) ? Math.round(n) : undefined;
}

function parseNullableFloat(raw: FormDataEntryValue | null): number | null | undefined {
  if (raw === null) return undefined;
  const trimmed = String(raw).trim();
  if (trimmed === '') return null;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : undefined;
}

function parseNullableString(raw: FormDataEntryValue | null): string | null | undefined {
  if (raw === null) return undefined;
  const trimmed = String(raw).trim();
  return trimmed === '' ? null : trimmed;
}

function parseStringList(raw: FormDataEntryValue | null): string[] | undefined {
  if (raw === null) return undefined;
  const trimmed = String(raw);
  return trimmed
    .split('\n')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

// ---------------------------------------------------------------------------
// Profile text updates (open to non-Pro users so they can stage content)
// ---------------------------------------------------------------------------

export async function updateProfileAction(formData: FormData): Promise<ActionResult> {
  const ctx = await requireEditor(formData.get('ownerUserId'));
  if ('error' in ctx) return ctx;
  const { actorUserId, ownerUserId, db } = ctx;

  // An update can create the row (upsertProfile), which skips the Player Pro check, so a parent
  // creates a child's profile only through createPlayerProfileAction. The owner keeps that path.
  if (actorUserId !== ownerUserId) {
    const { data: existing, error: readError } = await db
      .from('player_profiles')
      .select('user_id')
      .eq('user_id', ownerUserId)
      .maybeSingle();
    if (readError) {
      console.error(`[players/me] profile read failed actor=${actorUserId} owner=${ownerUserId}:`, readError.message);
      return { error: 'Failed to update profile.' };
    }
    if (!existing) return { error: 'Create the profile first.' };
  }

  const handleRaw = formData.get('handle');
  const handle =
    typeof handleRaw === 'string' && handleRaw.trim().length > 0
      ? handleRaw.trim().toLowerCase()
      : null;

  const update: PlayerProfileUpdate & { handle?: string } = {
    headline: parseNullableString(formData.get('headline')),
    bio: parseNullableString(formData.get('bio')),
    heightInches: parseNullableInt(formData.get('heightInches')),
    weightLbs: parseNullableInt(formData.get('weightLbs')),
    gpa: parseNullableFloat(formData.get('gpa')),
    satScore: parseNullableInt(formData.get('satScore')),
    actScore: parseNullableInt(formData.get('actScore')),
    sixtyYardDashSeconds: parseNullableFloat(formData.get('sixtyYardDashSeconds')),
    exitVelocityMph: parseNullableInt(formData.get('exitVelocityMph')),
    pitchVelocityMph: parseNullableInt(formData.get('pitchVelocityMph')),
    popTimeSeconds: parseNullableFloat(formData.get('popTimeSeconds')),
    targetMajors: parseStringList(formData.get('targetMajors')),
    achievements: parseStringList(formData.get('achievements')),
    updatedBy: actorUserId,
  };

  if (handle) {
    if (!HANDLE_REGEX.test(handle)) {
      return { error: 'Handle must be 3–32 characters using lowercase letters, numbers, hyphen, or underscore.' };
    }
    const available = await isHandleAvailable(db, handle, ownerUserId);
    if (!available) return { error: 'That handle is already taken.' };
    update.handle = handle;
  }

  try {
    await upsertProfile(db, ownerUserId, update);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to update profile.';
    return { error: message };
  }

  revalidateProfilePages();
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Profile photo upload (Pro required)
// ---------------------------------------------------------------------------

export async function uploadProfilePhotoAction(formData: FormData): Promise<ActionResult> {
  const ctx = await requireEditor(formData.get('ownerUserId'));
  if ('error' in ctx) return ctx;
  const { actorUserId, ownerUserId, db } = ctx;

  const { isPro } = await getPlayerPro(ownerUserId);
  if (!isPro) return { error: 'Photo uploads require a Pro subscription.' };

  const file = formData.get('photo') as File | null;
  if (!file || file.size === 0) return { error: 'No file provided.' };
  if (file.size > 5 * 1024 * 1024) return { error: 'Photo must be under 5 MB.' };

  const meta = safeImageFileMeta(file);
  if (!meta) {
    return { error: 'Only JPG, PNG, GIF, or WebP images are allowed.' };
  }
  const storagePath = `${ownerUserId}/profile.${meta.ext}`;

  const { error: uploadErr } = await db.storage
    .from(PLAYER_MEDIA_BUCKET)
    .upload(storagePath, file, { upsert: true, contentType: meta.contentType });
  if (uploadErr) return { error: `Upload failed: ${uploadErr.message}` };

  const { data: { publicUrl } } = db.storage.from(PLAYER_MEDIA_BUCKET).getPublicUrl(storagePath);
  const cacheBusted = `${publicUrl}?v=${Date.now()}`;

  try {
    await upsertProfile(db, ownerUserId, { profilePhotoUrl: cacheBusted, updatedBy: actorUserId });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to save photo.';
    return { error: message };
  }

  revalidateProfilePages();
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Publish toggle (Pro required to flip to public)
// ---------------------------------------------------------------------------

export async function togglePublicAction(
  makePublic: boolean,
  ownerUserId?: string,
): Promise<ActionResult> {
  const ctx = await requireEditor(ownerUserId);
  if ('error' in ctx) return ctx;
  const { actorUserId, db } = ctx;

  if (makePublic) {
    const { isPro } = await getPlayerPro(ctx.ownerUserId);
    if (!isPro) return { error: 'Publishing publicly requires a Pro subscription.' };
  }

  try {
    // /p/[handle] gates on visibility; toRow keeps is_public in step with it.
    await upsertProfile(db, ctx.ownerUserId, { visibility: makePublic ? 'public' : 'private', updatedBy: actorUserId });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to update visibility.';
    return { error: message };
  }

  revalidateProfilePages();
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Highlights — add/delete
// ---------------------------------------------------------------------------

const VALID_PROVIDERS: VideoProvider[] = ['youtube', 'hudl', 'vimeo', 'other'];

export async function addHighlightAction(formData: FormData): Promise<ActionResult> {
  const ctx = await requireEditor(formData.get('ownerUserId'));
  if ('error' in ctx) return ctx;
  const { ownerUserId, db } = ctx;

  const { isPro } = await getPlayerPro(ownerUserId);
  if (!isPro) return { error: 'Highlights require a Pro subscription.' };

  const title = String(formData.get('title') ?? '').trim();
  const url = String(formData.get('url') ?? '').trim();
  const providerRaw = String(formData.get('provider') ?? '').trim();

  if (!title) return { error: 'Title is required.' };
  if (!url) return { error: 'URL is required.' };

  // Validate URL scheme up front to prevent javascript:/data: vectors
  // that would later be rendered as iframe src or anchor href.
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(url);
  } catch {
    return { error: 'Invalid URL.' };
  }
  if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
    return { error: 'URL must use http or https.' };
  }

  let provider: VideoProvider = 'other';
  if (VALID_PROVIDERS.includes(providerRaw as VideoProvider)) {
    provider = providerRaw as VideoProvider;
  } else {
    // Best-effort detect from URL host
    const host = parsedUrl.hostname.toLowerCase();
    if (host.endsWith('youtube.com') || host === 'youtu.be') provider = 'youtube';
    else if (host.endsWith('hudl.com')) provider = 'hudl';
    else if (host.endsWith('vimeo.com')) provider = 'vimeo';
  }

  try {
    await addHighlight(db, ownerUserId, { title, url, provider });
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Failed to add highlight.' };
  }

  revalidateProfilePages();
  return { ok: true };
}

export async function deleteHighlightAction(id: string, ownerUserId?: string): Promise<ActionResult> {
  const ctx = await requireEditor(ownerUserId);
  if ('error' in ctx) return ctx;
  const { db } = ctx;

  try {
    // Scoped to the owner's rows, so an id of another user's highlight deletes nothing.
    await deleteHighlight(db, ctx.ownerUserId, id);
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Failed to delete highlight.' };
  }

  revalidateProfilePages();
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Gallery photos — upload/delete
// ---------------------------------------------------------------------------

export async function uploadGalleryPhotoAction(formData: FormData): Promise<ActionResult> {
  const ctx = await requireEditor(formData.get('ownerUserId'));
  if ('error' in ctx) return ctx;
  const { ownerUserId, db } = ctx;

  const { isPro } = await getPlayerPro(ownerUserId);
  if (!isPro) return { error: 'Gallery uploads require a Pro subscription.' };

  const file = formData.get('photo') as File | null;
  const caption = parseNullableString(formData.get('caption')) ?? null;

  if (!file || file.size === 0) return { error: 'No file provided.' };
  if (file.size > 5 * 1024 * 1024) return { error: 'Photo must be under 5 MB.' };

  const meta = safeImageFileMeta(file);
  if (!meta) {
    return { error: 'Only JPG, PNG, GIF, or WebP images are allowed.' };
  }
  const storagePath = `${ownerUserId}/gallery/${Date.now()}.${meta.ext}`;

  const { error: uploadErr } = await db.storage
    .from(PLAYER_MEDIA_BUCKET)
    .upload(storagePath, file, { upsert: false, contentType: meta.contentType });
  if (uploadErr) return { error: `Upload failed: ${uploadErr.message}` };

  try {
    await addPhoto(db, ownerUserId, { storagePath, caption });
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Failed to save photo.' };
  }

  revalidateProfilePages();
  return { ok: true };
}

export async function deleteGalleryPhotoAction(id: string, ownerUserId?: string): Promise<ActionResult> {
  const ctx = await requireEditor(ownerUserId);
  if ('error' in ctx) return ctx;
  const { db } = ctx;

  // Look up storage path so we can remove the object too. Scoped to the
  // owner's rows, so an id of another user's photo removes nothing.
  const { data: row } = await db
    .from('player_profile_photos')
    .select('storage_path')
    .eq('id', id)
    .eq('user_id', ctx.ownerUserId)
    .maybeSingle();

  if (row?.storage_path) {
    const { error: removeErr } = await db.storage
      .from(PLAYER_MEDIA_BUCKET)
      .remove([row.storage_path]);
    // Log but proceed — leaving an orphan storage object is cheaper than a
    // stale DB row pointing at a file the user thinks they deleted.
    if (removeErr) {
      console.error('[players/me] gallery object removal failed:', removeErr.message);
    }
  }

  try {
    await deletePhoto(db, ctx.ownerUserId, id);
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Failed to delete photo.' };
  }

  revalidateProfilePages();
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Create a recruiting profile (rostered players covered by a plan that
// includes Player Pro; self-signup players get one at sign-in)
// ---------------------------------------------------------------------------

export async function createPlayerProfileAction(formData: FormData): Promise<ActionResult> {
  const ctx = await requireEditor(formData.get('ownerUserId'));
  if ('error' in ctx) return ctx;
  const { actorUserId, ownerUserId, db } = ctx;

  const { isPro } = await getPlayerPro(ownerUserId);
  const result = await createRecruitingProfile(db, ownerUserId, String(formData.get('handle') ?? ''), isPro, actorUserId);
  if ('ok' in result) {
    revalidatePath('/players/me');
    revalidatePath('/players/profile/[userId]', 'page');
  }
  return result;
}
