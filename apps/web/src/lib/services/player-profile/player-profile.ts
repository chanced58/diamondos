import type { SupabaseClient } from '@supabase/supabase-js';
import {
  CANNOT_EDIT_PROFILE_MESSAGE,
  createPlayerProfileSchema,
  playerProfileQuerySchema,
  setProfileVisibilitySchema,
  updatePlayerProfileSchema,
  type CareerStatsResponse,
  type PlayerProfile,
  type PlayerProfileResponse,
} from '@baseball/shared';
import { getProfileByUserId, isHandleAvailable, updateProfile, upsertProfile } from '@baseball/database';
import { getAppOrigin } from '@/lib/auth/app-url';
import { reportError } from '@/lib/errors/report-error';
import { normalizePlayerHandle } from '@/lib/player-handle';
import { PLAYER_MEDIA_BUCKET, type PlayerProStatus } from '@/lib/player-pro';
import { formatProfileDate, proBadge } from '@/lib/player-pro-badge';
import { readPlayerProStates } from '@/lib/player-pro-status';
import { canEditRecruitingProfile } from '@/lib/player-profile-access';
import { createRecruitingProfile } from '@/lib/player-profile-create';
import { loadRecruitingProfileForEditor } from '@/lib/player-profile-load';
import { battingCells, pitchingCells } from '@/lib/stats/career-stat-cells';
import { loadCareerStats } from '@/lib/stats/load-career-stats';
import type { CareerLine } from '@/lib/stats/career-stats';
import { STALE_EDIT_MESSAGE } from '../player-development/messages';
import { invalidInput, serviceError, serviceOk, type ServiceResult } from '../result';

/**
 * A player's recruiting profile, shared by the web's `/players/me` actions and the
 * `/api/m/v1/players/:userId/*` routes. The owner or a linked parent may read and change
 * it here (`canEditRecruitingProfile`); the public page is separate and applies visibility.
 */

type OwnerResult = ServiceResult<{ userId: string }>;

const LOAD_FAILED = 'Could not load the profile. Try again.';
const SAVE_FAILED = 'Failed to update profile.';
const MISSING_PROFILE = 'Create the profile first.';
const HANDLE_TAKEN = 'That handle is already taken.';
const SUGGESTED_HANDLE_LENGTH = 32;

function reportFailure(area: 'load' | 'write', actorUserId: string, playerUserId: string, error: unknown, step: string) {
  reportError(`player-profile.${area}`, error, { userId: actorUserId, details: { playerUserId, step } });
  return serviceError('failed', area === 'load' ? LOAD_FAILED : SAVE_FAILED);
}

/** The refusal when the actor is neither the player nor a linked parent; null when they may go on. */
async function accessRefusal(
  db: SupabaseClient,
  actorUserId: string,
  playerUserId: string,
  area: 'load' | 'write',
): Promise<ServiceResult<never> | null> {
  try {
    if (await canEditRecruitingProfile(db, actorUserId, playerUserId)) return null;
    return serviceError('forbidden', CANNOT_EDIT_PROFILE_MESSAGE);
  } catch (error) {
    return reportFailure(area, actorUserId, playerUserId, error, 'access');
  }
}

/** Unlike `getPlayerPro`, throws when a read fails, so an outage never reads as "not Pro, no profile". */
async function readProStatus(db: SupabaseClient, playerUserId: string): Promise<PlayerProStatus> {
  const [states, profile] = await Promise.all([
    readPlayerProStates(db, [playerUserId]),
    getProfileByUserId(db, playerUserId),
  ]);
  const state = states.get(playerUserId);
  if (!state) throw new Error(`no Player Pro status for user ${playerUserId}`);
  return { ...state, profile };
}

async function readIsPro(db: SupabaseClient, playerUserId: string): Promise<boolean> {
  return (await readPlayerProStates(db, [playerUserId])).get(playerUserId)?.isPro === true;
}

function publicUrlFor(profile: PlayerProfile | null): string | null {
  const origin = getAppOrigin();
  return profile && origin ? `${origin}/p/${profile.handle}` : null;
}

export async function loadPlayerProfile(
  db: SupabaseClient,
  actorUserId: string,
  input: unknown,
): Promise<ServiceResult<PlayerProfileResponse>> {
  const parsed = playerProfileQuerySchema.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  const { playerUserId } = parsed.data;
  const refusal = await accessRefusal(db, actorUserId, playerUserId, 'load');
  if (refusal) return refusal;

  try {
    const data = await loadRecruitingProfileForEditor(db, playerUserId, (userId) => readProStatus(db, userId));
    return serviceOk({
      profile: data.profile,
      highlights: data.highlights.map(({ id, title, url }) => ({ id, title, url })),
      photos: data.photos.map((photo) => ({
        id: photo.id,
        url: db.storage.from(PLAYER_MEDIA_BUCKET).getPublicUrl(photo.storagePath).data.publicUrl,
        caption: photo.caption ?? null,
      })),
      pro: { isPro: data.proStatus.isPro, ...proBadge(data.proStatus, formatProfileDate) },
      firstName: data.firstName,
      lastName: data.lastName,
      suggestedHandle: normalizePlayerHandle(`${data.firstName}${data.lastName}`).slice(0, SUGGESTED_HANDLE_LENGTH),
      publicUrl: publicUrlFor(data.profile),
      lastEditedBy: data.lastEditedBy,
    });
  } catch (error) {
    return reportFailure('load', actorUserId, playerUserId, error, 'profile');
  }
}

export async function createPlayerProfile(db: SupabaseClient, actorUserId: string, input: unknown): Promise<OwnerResult> {
  const parsed = createPlayerProfileSchema.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  const { playerUserId, handle } = parsed.data;
  const refusal = await accessRefusal(db, actorUserId, playerUserId, 'write');
  if (refusal) return refusal;

  try {
    const isPro = await readIsPro(db, playerUserId);
    const result = await createRecruitingProfile(db, playerUserId, handle, isPro, actorUserId);
    return 'error' in result ? serviceError('invalid', result.error) : serviceOk({ userId: playerUserId });
  } catch (error) {
    return reportFailure('write', actorUserId, playerUserId, error, 'create');
  }
}

/**
 * Saves the typed details; fields left out stay as they are. `createMissing` is the web form's
 * path only: a player's own first save there creates the row, without a Player Pro check.
 */
export async function updatePlayerProfile(
  db: SupabaseClient,
  actorUserId: string,
  input: unknown,
  { createMissing = false }: { createMissing?: boolean } = {},
): Promise<OwnerResult> {
  const parsed = updatePlayerProfileSchema.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  const { playerUserId, expectedUpdatedAt, ...fields } = parsed.data;
  const refusal = await accessRefusal(db, actorUserId, playerUserId, 'write');
  if (refusal) return refusal;

  const mayCreate = createMissing && actorUserId === playerUserId;
  const update = { ...fields, updatedBy: actorUserId };
  try {
    if (!mayCreate && !(await getProfileByUserId(db, playerUserId))) return serviceError('not_found', MISSING_PROFILE);
    if (fields.handle && !(await isHandleAvailable(db, fields.handle, playerUserId))) {
      return serviceError('conflict', HANDLE_TAKEN);
    }
    if (mayCreate) {
      await upsertProfile(db, playerUserId, update);
    } else if (!(await updateProfile(db, playerUserId, update, expectedUpdatedAt))) {
      return serviceError('conflict', STALE_EDIT_MESSAGE);
    }
    return serviceOk({ userId: playerUserId });
  } catch (error) {
    // Someone took the handle between the check and the write.
    if ((error as { code?: string } | null)?.code === '23505') return serviceError('conflict', HANDLE_TAKEN);
    return reportFailure('write', actorUserId, playerUserId, error, 'update');
  }
}

/** Publishes the profile (Player Pro only) or makes it private (always allowed). */
export async function setPlayerProfileVisibility(
  db: SupabaseClient,
  actorUserId: string,
  input: unknown,
): Promise<OwnerResult> {
  const parsed = setProfileVisibilitySchema.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  const { playerUserId, isPublic } = parsed.data;
  const refusal = await accessRefusal(db, actorUserId, playerUserId, 'write');
  if (refusal) return refusal;

  try {
    if (isPublic && !(await readIsPro(db, playerUserId))) {
      return serviceError('forbidden', 'Publishing publicly requires a Pro subscription.');
    }
    // /p/[handle] gates on visibility; the query helper keeps is_public in step with it.
    const saved = await updateProfile(db, playerUserId, {
      visibility: isPublic ? 'public' : 'private',
      updatedBy: actorUserId,
    });
    return saved ? serviceOk({ userId: playerUserId }) : serviceError('not_found', MISSING_PROFILE);
  } catch (error) {
    return reportFailure('write', actorUserId, playerUserId, error, 'visibility');
  }
}

function toWireLine(line: CareerLine) {
  return {
    batting: line.batting ? battingCells(line.batting) : null,
    pitching: line.pitching ? pitchingCells(line.pitching) : null,
  };
}

/** Career totals and seasons across every team, as the web profile shows them. */
export async function loadPlayerCareerStats(
  db: SupabaseClient,
  actorUserId: string,
  input: unknown,
): Promise<ServiceResult<CareerStatsResponse>> {
  const parsed = playerProfileQuerySchema.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  const { playerUserId } = parsed.data;
  const refusal = await accessRefusal(db, actorUserId, playerUserId, 'load');
  if (refusal) return refusal;

  try {
    // Names only label the lines, which the app doesn't show.
    const stats = await loadCareerStats(db, playerUserId, '', '');
    if (!stats) return serviceOk({ career: null, seasons: [], imported: [] });
    return serviceOk({
      career: toWireLine(stats.career),
      seasons: stats.seasons.map((season) => ({
        key: season.key,
        title: season.teamName,
        subtitle: season.seasonName,
        ...toWireLine(season),
      })),
      imported: stats.imported.map((row) => ({
        key: `${row.key}:${row.seasonYear}:${row.seasonLabel ?? ''}`,
        title: row.playerName,
        subtitle: `${row.seasonLabel ?? row.seasonYear} · Imported`,
        ...toWireLine(row),
      })),
    });
  } catch (error) {
    return reportFailure('load', actorUserId, playerUserId, error, 'career stats');
  }
}
