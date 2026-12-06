import type { SupabaseClient } from '@supabase/supabase-js';
import {
  leaguePromotionItemInputSchema,
  leaguePromotionsInputSchema,
  moveLeaguePromotionInputSchema,
  setLeaguePromotionDisplayInputSchema,
  type PromotionDisplay,
  type PromotionKind,
} from '@baseball/shared';
import { LEAGUE_MEDIA_BUCKET, leagueMediaPublicUrl, leaguePromotionsAllowed } from '@/lib/league-home/promotions';
import { reportError } from '@/lib/errors/report-error';
import { authorizeLeagueStaff, type LeagueStaffAccess } from './authorize';
import { invalidInput, serviceError, serviceOk, type ServiceResult } from '../result';

/**
 * League announcements and sponsor ads (see LeagueAnnouncement / SponsorAd in
 * CLAUDE.md): the admin and plan gate, the admin list, the display choice, and
 * the pieces the announcement and sponsor ad services share. League admins and
 * platform admins manage them, only on a plan with league management.
 */

const ADMIN_ONLY = 'Only league admins can manage announcements and sponsor ads.';
export const PLAN_REQUIRED = 'Announcements and sponsor ads need a plan with league management.';
const FAILED = 'Something went wrong. Please try again.';
export const STALE_EDIT = 'Someone else changed this since you opened it. Reload the page and try again.';

export type PromotionTable = 'league_announcements' | 'league_sponsor_ads';

export interface AdminAnnouncement {
  id: string;
  title: string;
  body: string;
  imagePath: string | null;
  imageUrl: string | null;
  linkUrl: string | null;
  endsAt: string | null;
  timeZone: string;
  sortOrder: number;
  /** The row's version: an edit sends it back and is refused when the row changed since. */
  updatedAt: string;
}

export interface AdminSponsorAd {
  id: string;
  sponsorName: string;
  imagePath: string;
  imageUrl: string;
  linkUrl: string | null;
  startsAt: string | null;
  endsAt: string | null;
  timeZone: string;
  sortOrder: number;
  updatedAt: string;
}

export interface LeaguePromotionsAdminView {
  /** False when the league's plan lacks league management: listed read-only, hidden from the league home. */
  allowed: boolean;
  announcementsDisplay: PromotionDisplay;
  sponsorAdsDisplay: PromotionDisplay;
  announcements: AdminAnnouncement[];
  sponsorAds: AdminSponsorAd[];
}

/** A league admin (or platform admin) of a league whose plan includes league management. */
export async function authorizePromotionWrite(
  db: SupabaseClient,
  actorUserId: string,
  leagueId: string,
): Promise<ServiceResult<LeagueStaffAccess>> {
  const access = await authorizeLeagueStaff(db, actorUserId, leagueId, {
    requireAdmin: true,
    allowPlatformAdmin: true,
    forbiddenMessage: ADMIN_ONLY,
  });
  if (!access.ok) return access;
  if (!(await leaguePromotionsAllowed(db, leagueId))) return serviceError('forbidden', PLAN_REQUIRED);
  return access;
}

/** The bucket folder a kind's photos go in. */
export function mediaFolder(kind: PromotionKind): string {
  return kind === 'announcements' ? 'announcements' : 'ads';
}

/** Whether a photo path is one the upload route made for this league and kind. */
export function ownsMediaPath(leagueId: string, kind: PromotionKind, path: string): boolean {
  const prefix = `${leagueId}/${mediaFolder(kind)}/`;
  return path.startsWith(prefix) && /^[A-Za-z0-9-]+\.(png|jpg|webp)$/.test(path.slice(prefix.length));
}

/** Removes photos no item uses any more. Never fails the caller; a failure is reported. */
export async function removeLeagueMedia(
  db: SupabaseClient,
  paths: string[],
  context: { leagueId: string; actorUserId: string },
): Promise<void> {
  if (paths.length === 0) return;
  try {
    const { error } = await db.storage.from(LEAGUE_MEDIA_BUCKET).remove(paths);
    if (error) throw new Error(error.message);
  } catch (error) {
    reportError('league.promotions', error, {
      userId: context.actorUserId,
      details: { leagueId: context.leagueId, paths, step: 'removeLeagueMedia' },
    });
  }
}

/** Logs a failed write and answers the generic failure. */
export function promotionFailed<T = never>(
  step: string,
  leagueId: string,
  actorUserId: string,
  error: unknown,
): ServiceResult<T> {
  console.error(`[league-promotions] ${step} failed league=${leagueId} actor=${actorUserId}:`, error);
  return serviceError('failed', FAILED);
}

interface OrderedRow {
  id: string;
  sort_order: number;
  image_path: string | null;
}

/** The league's items of a table, in order (id, sort_order, image_path). */
export async function readOrderedItems(
  db: SupabaseClient,
  table: PromotionTable,
  leagueId: string,
): Promise<{ rows: OrderedRow[] } | { error: unknown }> {
  const { data, error } = await db
    .from(table)
    .select('id, sort_order, image_path')
    .eq('league_id', leagueId)
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: true });
  if (error) return { error };
  return { rows: (data ?? []) as OrderedRow[] };
}

/** One of the league's items (its id and photo), or null when the league has no such item. */
export async function readOwnItem(
  db: SupabaseClient,
  table: PromotionTable,
  leagueId: string,
  id: string,
): Promise<{ row: OwnItem | null } | { error: unknown }> {
  const { data, error } = await db.from(table).select('id, image_path, updated_at').eq('id', id).eq('league_id', leagueId).maybeSingle();
  if (error) return { error };
  return { row: (data as OwnItem | null) ?? null };
}

interface OwnItem {
  id: string;
  image_path: string | null;
  updated_at: string;
}

/**
 * Saves an edit of one of the league's items, only if the row is still the
 * version the editor opened (`expectedUpdatedAt`), then removes the photo it
 * replaced. A stale edit is refused before anything changes, so it can neither
 * point the item back at a photo already removed nor remove the newer one.
 */
export async function updatePromotionItem(
  db: SupabaseClient,
  actorUserId: string,
  table: PromotionTable,
  target: { leagueId: string; id: string; expectedUpdatedAt: string; imagePath: string | null },
  fields: Record<string, unknown>,
  notFoundMessage: string,
): Promise<ServiceResult<{ id: string }>> {
  const { leagueId, id, expectedUpdatedAt, imagePath } = target;
  const existing = await readOwnItem(db, table, leagueId, id);
  if ('error' in existing) return promotionFailed(`update ${table}`, leagueId, actorUserId, existing.error);
  if (!existing.row) return serviceError('not_found', notFoundMessage);
  if (existing.row.updated_at !== expectedUpdatedAt) return serviceError('conflict', STALE_EDIT);

  const { data, error } = await db
    .from(table)
    .update(fields)
    .eq('id', id)
    .eq('league_id', leagueId)
    .eq('updated_at', expectedUpdatedAt)
    .select('id');
  if (error) return promotionFailed(`update ${table}`, leagueId, actorUserId, error);
  // Changed between the read and the write: nothing was written.
  if (!data || (data as unknown[]).length === 0) return serviceError('conflict', STALE_EDIT);

  const oldPhoto = existing.row.image_path;
  if (oldPhoto && oldPhoto !== imagePath) await removeLeagueMedia(db, [oldPhoto], { leagueId, actorUserId });
  return serviceOk({ id });
}

/** Deletes one of the league's items and then its photo. */
export async function deletePromotionItem(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
  table: PromotionTable,
  notFoundMessage: string,
): Promise<ServiceResult<{ id: string }>> {
  const parsed = leaguePromotionItemInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { leagueId, id } = parsed.data;

  const access = await authorizePromotionWrite(db, actorUserId, leagueId);
  if (!access.ok) return access;

  const existing = await readOwnItem(db, table, leagueId, id);
  if ('error' in existing) return promotionFailed(`delete ${table}`, leagueId, actorUserId, existing.error);
  if (!existing.row) return serviceError('not_found', notFoundMessage);

  const { error } = await db.from(table).delete().eq('id', id).eq('league_id', leagueId);
  if (error) return promotionFailed(`delete ${table}`, leagueId, actorUserId, error);

  if (existing.row.image_path) await removeLeagueMedia(db, [existing.row.image_path], { leagueId, actorUserId });
  return serviceOk({ id });
}

/**
 * Moves one of the league's items up or down. The database function renumbers
 * the list in one transaction under a per-league, per-kind lock, so concurrent
 * moves never leave two items in one position; at either end it stays put.
 */
export async function movePromotionItem(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
  kind: PromotionKind,
  notFoundMessage: string,
): Promise<ServiceResult<{ id: string }>> {
  const parsed = moveLeaguePromotionInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { leagueId, id, direction } = parsed.data;

  const access = await authorizePromotionWrite(db, actorUserId, leagueId);
  if (!access.ok) return access;

  const { data, error } = await db.rpc('move_league_promotion', {
    p_kind: kind,
    p_league_id: leagueId,
    p_id: id,
    p_direction: direction,
  });
  if (error) return promotionFailed(`move ${kind}`, leagueId, actorUserId, error);
  if (data !== true) return serviceError('not_found', notFoundMessage);
  return serviceOk({ id });
}

/** The league's announcements and sponsor ads for the admin page, ended ones included. */
export async function listLeaguePromotions(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<LeaguePromotionsAdminView>> {
  const parsed = leaguePromotionsInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { leagueId } = parsed.data;

  const access = await authorizeLeagueStaff(db, actorUserId, leagueId, {
    requireAdmin: true,
    allowPlatformAdmin: true,
    forbiddenMessage: ADMIN_ONLY,
  });
  if (!access.ok) return access;

  const [allowed, leagueRead, announcementRead, adRead] = await Promise.all([
    leaguePromotionsAllowed(db, leagueId),
    db.from('leagues').select('announcements_display, sponsor_ads_display').eq('id', leagueId).maybeSingle(),
    db
      .from('league_announcements')
      .select('id, title, body, image_path, link_url, ends_at, time_zone, sort_order, updated_at')
      .eq('league_id', leagueId)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true }),
    db
      .from('league_sponsor_ads')
      .select('id, sponsor_name, image_path, link_url, starts_at, ends_at, time_zone, sort_order, updated_at')
      .eq('league_id', leagueId)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true }),
  ]);
  const readError = leagueRead.error ?? announcementRead.error ?? adRead.error;
  if (readError) return promotionFailed('listLeaguePromotions', leagueId, actorUserId, readError);

  const displays = (leagueRead.data ?? {}) as { announcements_display?: PromotionDisplay; sponsor_ads_display?: PromotionDisplay };
  const announcements = ((announcementRead.data ?? []) as Array<Record<string, unknown>>).map((row) => ({
    id: row.id as string,
    title: row.title as string,
    body: row.body as string,
    imagePath: (row.image_path as string | null) ?? null,
    imageUrl: row.image_path ? leagueMediaPublicUrl(db, row.image_path as string) : null,
    linkUrl: (row.link_url as string | null) ?? null,
    endsAt: (row.ends_at as string | null) ?? null,
    timeZone: row.time_zone as string,
    sortOrder: row.sort_order as number,
    updatedAt: row.updated_at as string,
  }));
  const sponsorAds = ((adRead.data ?? []) as Array<Record<string, unknown>>).map((row) => ({
    id: row.id as string,
    sponsorName: row.sponsor_name as string,
    imagePath: row.image_path as string,
    imageUrl: leagueMediaPublicUrl(db, row.image_path as string),
    linkUrl: (row.link_url as string | null) ?? null,
    startsAt: (row.starts_at as string | null) ?? null,
    endsAt: (row.ends_at as string | null) ?? null,
    timeZone: row.time_zone as string,
    sortOrder: row.sort_order as number,
    updatedAt: row.updated_at as string,
  }));

  return serviceOk({
    allowed,
    announcementsDisplay: displays.announcements_display ?? 'constant',
    sponsorAdsDisplay: displays.sponsor_ads_display ?? 'constant',
    announcements,
    sponsorAds,
  });
}

/** Hidden, constant or slideshow, for announcements or sponsor ads. */
export async function setLeaguePromotionDisplay(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<{ kind: PromotionKind; display: PromotionDisplay }>> {
  const parsed = setLeaguePromotionDisplayInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { leagueId, kind, display } = parsed.data;

  const access = await authorizePromotionWrite(db, actorUserId, leagueId);
  if (!access.ok) return access;

  const column = kind === 'announcements' ? 'announcements_display' : 'sponsor_ads_display';
  const { error } = await db.from('leagues').update({ [column]: display }).eq('id', leagueId);
  if (error) return promotionFailed('setLeaguePromotionDisplay', leagueId, actorUserId, error);
  return serviceOk({ kind, display });
}
