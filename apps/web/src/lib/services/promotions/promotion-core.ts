import type { SupabaseClient } from '@supabase/supabase-js';
import { promotionWindow, type PromotionDisplay, type PromotionKind } from '@baseball/shared';
import { LEAGUE_MEDIA_BUCKET, leagueMediaPublicUrl } from '@/lib/league-home/promotions';
import { reportError } from '@/lib/errors/report-error';
import {
  ownerColumn,
  ownerNoun,
  ownerTable,
  isTeamOwner,
  ownsOwnerMediaPath,
  promotionErrorArea,
  promotionTable,
  type PromotionOwner,
} from './owner';
import { serviceError, serviceOk, type ServiceResult } from '../result';

/**
 * Announcements and sponsor ads for either owner (a league or an
 * organization): the reads and writes the league and organization services
 * share once they have authorized the actor. See LeagueAnnouncement, SponsorAd
 * and OrganizationHome in CLAUDE.md.
 */

export const PLAN_REQUIRED = 'Announcements and sponsor ads need a plan with league management.';
export const STALE_EDIT = 'Someone else changed this since you opened it. Reload the page and try again.';
const FAILED = 'Something went wrong. Please try again.';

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
  /** Organization items only: also shown on the organization's league homes. */
  showOnLeagueHomes?: boolean;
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
  /** Organization items only: also shown on the organization's league homes. */
  showOnLeagueHomes?: boolean;
}

export interface PromotionsAdminView {
  /** False when the owner's plan lacks league management: listed read-only, hidden from the public pages. */
  allowed: boolean;
  announcementsDisplay: PromotionDisplay;
  sponsorAdsDisplay: PromotionDisplay;
  announcements: AdminAnnouncement[];
  sponsorAds: AdminSponsorAd[];
}

function ownerIdKey(owner: PromotionOwner): 'leagueId' | 'organizationId' | 'teamId' | 'opponentTeamId' {
  if (owner.kind === 'team') return 'teamId';
  if (owner.kind === 'opponent_team') return 'opponentTeamId';
  return owner.kind === 'league' ? 'leagueId' : 'organizationId';
}

function article(owner: PromotionOwner): string {
  return owner.kind === 'organization' ? 'An' : 'A';
}

/** Removes photos no item uses any more. Never fails the caller; a failure is reported. */
export async function removePromotionMedia(
  db: SupabaseClient,
  paths: string[],
  context: { owner: PromotionOwner; actorUserId: string },
): Promise<void> {
  if (paths.length === 0) return;
  const { owner, actorUserId } = context;
  try {
    const { error } = await db.storage.from(LEAGUE_MEDIA_BUCKET).remove(paths);
    if (error) throw new Error(error.message);
  } catch (error) {
    reportError(promotionErrorArea(owner), error, {
      userId: actorUserId,
      details: {
        [ownerIdKey(owner)]: owner.id,
        paths,
        step: owner.kind === 'league' ? 'removeLeagueMedia' : 'removePromotionMedia',
      },
    });
  }
}

/** Logs a failed write and answers the generic failure. */
export function promotionFailed<T = never>(
  step: string,
  owner: PromotionOwner,
  actorUserId: string,
  error: unknown,
): ServiceResult<T> {
  console.error(`[${owner.kind}-promotions] ${step} failed ${owner.kind}=${owner.id} actor=${actorUserId}:`, error);
  return serviceError('failed', FAILED);
}

export interface OrderedRow {
  id: string;
  sort_order: number;
  image_path: string | null;
}

/** The owner's items of a kind, in order (id, sort_order, image_path). */
export async function readOrderedItems(
  db: SupabaseClient,
  owner: PromotionOwner,
  kind: PromotionKind,
): Promise<{ rows: OrderedRow[] } | { error: unknown }> {
  const { data, error } = await db
    .from(promotionTable(owner, kind))
    .select('id, sort_order, image_path')
    .eq(ownerColumn(owner), owner.id)
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: true });
  if (error) return { error };
  return { rows: (data ?? []) as OrderedRow[] };
}

interface OwnItem {
  id: string;
  image_path: string | null;
  updated_at: string;
}

/** One of the owner's items (its id, photo and version), or null when the owner has no such item. */
export async function readOwnItem(
  db: SupabaseClient,
  owner: PromotionOwner,
  kind: PromotionKind,
  id: string,
): Promise<{ row: OwnItem | null } | { error: unknown }> {
  const { data, error } = await db
    .from(promotionTable(owner, kind))
    .select('id, image_path, updated_at')
    .eq('id', id)
    .eq(ownerColumn(owner), owner.id)
    .maybeSingle();
  if (error) return { error };
  return { row: (data as OwnItem | null) ?? null };
}

/**
 * Saves an edit of one of the owner's items, only if the row is still the
 * version the editor opened (`expectedUpdatedAt`), then removes the photo it
 * replaced. A stale edit is refused before anything changes, so it can neither
 * point the item back at a photo already removed nor remove the newer one.
 */
export async function updatePromotionItem(
  db: SupabaseClient,
  actorUserId: string,
  owner: PromotionOwner,
  kind: PromotionKind,
  target: { id: string; expectedUpdatedAt: string; imagePath: string | null },
  fields: Record<string, unknown>,
  notFoundMessage: string,
): Promise<ServiceResult<{ id: string }>> {
  const table = promotionTable(owner, kind);
  const { id, expectedUpdatedAt, imagePath } = target;
  const existing = await readOwnItem(db, owner, kind, id);
  if ('error' in existing) return promotionFailed(`update ${table}`, owner, actorUserId, existing.error);
  if (!existing.row) return serviceError('not_found', notFoundMessage);
  if (existing.row.updated_at !== expectedUpdatedAt) return serviceError('conflict', STALE_EDIT);

  const { data, error } = await db
    .from(table)
    .update(fields)
    .eq('id', id)
    .eq(ownerColumn(owner), owner.id)
    .eq('updated_at', expectedUpdatedAt)
    .select('id');
  if (error) return promotionFailed(`update ${table}`, owner, actorUserId, error);
  // Changed between the read and the write: nothing was written.
  if (!data || (data as unknown[]).length === 0) return serviceError('conflict', STALE_EDIT);

  const oldPhoto = existing.row.image_path;
  if (oldPhoto && oldPhoto !== imagePath) await removePromotionMedia(db, [oldPhoto], { owner, actorUserId });
  return serviceOk({ id });
}

/**
 * Creates an item last in the owner's order, refusing past `max`. An
 * organization's goes through insert_organization_promotion (atomic); a
 * league's keeps the read-then-insert it has always had.
 */
async function insertPromotionItem(
  db: SupabaseClient,
  actorUserId: string,
  owner: PromotionOwner,
  kind: PromotionKind,
  fields: Record<string, unknown>,
  max: number,
): Promise<ServiceResult<{ id: string }>> {
  const table = promotionTable(owner, kind);
  const noun = kind === 'announcements' ? 'announcements' : 'sponsor ads';
  const limitReached = serviceError('conflict', `${article(owner)} ${ownerNoun(owner)} can have at most ${max} ${noun}. Delete one first.`);

  if (isTeamOwner(owner)) {
    const { data, error } = await db.rpc('insert_team_sponsor_ad', {
      p_owner_kind: owner.kind,
      p_owner_id: owner.id,
      p_fields: fields,
      p_max: max,
      p_actor: actorUserId,
    });
    if (error) {
      if ((error as { hint?: string }).hint === 'promotion_limit_reached') return limitReached;
      return promotionFailed(`insert ${table}`, owner, actorUserId, error);
    }
    if (typeof data !== 'string') return promotionFailed(`insert ${table}`, owner, actorUserId, new Error('no id returned'));
    return serviceOk({ id: data });
  }

  if (owner.kind === 'organization') {
    // The limit check, the position and the insert run as one database step
    // under the organization's per-kind lock, so concurrent adds can't pass the limit.
    const { data, error } = await db.rpc('insert_organization_promotion', {
      p_kind: kind,
      p_organization_id: owner.id,
      p_fields: fields,
      p_max: max,
      p_actor: actorUserId,
    });
    if (error) {
      if ((error as { hint?: string }).hint === 'promotion_limit_reached') return limitReached;
      return promotionFailed(`insert ${table}`, owner, actorUserId, error);
    }
    if (typeof data !== 'string') return promotionFailed(`insert ${table}`, owner, actorUserId, new Error('no id returned'));
    return serviceOk({ id: data });
  }

  const read = await readOrderedItems(db, owner, kind);
  if ('error' in read) return promotionFailed(`insert ${table}`, owner, actorUserId, read.error);
  if (read.rows.length >= max) return limitReached;
  const sortOrder = read.rows.reduce((highest, row) => Math.max(highest, row.sort_order + 1), 0);
  const { data, error } = await db
    .from(table)
    .insert({ ...fields, [ownerColumn(owner)]: owner.id, sort_order: sortOrder, created_by: actorUserId })
    .select('id')
    .single();
  if (error || !data) return promotionFailed(`insert ${table}`, owner, actorUserId, error);
  return serviceOk({ id: (data as { id: string }).id });
}

function photoRefusal(owner: PromotionOwner): ServiceResult<never> {
  return serviceError('invalid', `That photo doesn't belong to this ${ownerNoun(owner)}.`);
}

/** Only organization items carry the league pages flag. */
function flagFields(owner: PromotionOwner, showOnLeagueHomes: boolean | undefined): Record<string, unknown> {
  return owner.kind === 'organization' ? { show_on_league_homes: showOnLeagueHomes ?? false } : {};
}

export interface AnnouncementInput {
  id?: string;
  title: string;
  body: string;
  imagePath: string | null;
  linkUrl: string | null;
  endsOn: string | null;
  timeZone: string;
  expectedUpdatedAt?: string;
  showOnLeagueHomes?: boolean;
}

/** Creates or edits an announcement of an owner the caller has authorized. */
export async function saveAnnouncementItem(
  db: SupabaseClient,
  actorUserId: string,
  owner: PromotionOwner,
  input: AnnouncementInput,
  max: number,
): Promise<ServiceResult<{ id: string }>> {
  if (input.imagePath && !ownsOwnerMediaPath(owner, 'announcements', input.imagePath)) return photoRefusal(owner);

  const { endsAt } = promotionWindow({ startsOn: null, endsOn: input.endsOn, timeZone: input.timeZone });
  const fields = {
    title: input.title,
    body: input.body,
    image_path: input.imagePath,
    link_url: input.linkUrl,
    ends_at: endsAt,
    time_zone: input.timeZone,
    ...flagFields(owner, input.showOnLeagueHomes),
  };

  if (input.id) {
    return updatePromotionItem(
      db,
      actorUserId,
      owner,
      'announcements',
      { id: input.id, expectedUpdatedAt: input.expectedUpdatedAt ?? '', imagePath: input.imagePath },
      fields,
      'Announcement not found.',
    );
  }
  return insertPromotionItem(db, actorUserId, owner, 'announcements', fields, max);
}

export interface SponsorAdInput {
  id?: string;
  sponsorName: string;
  imagePath: string;
  linkUrl: string | null;
  startsOn: string | null;
  endsOn: string | null;
  timeZone: string;
  expectedUpdatedAt?: string;
  showOnLeagueHomes?: boolean;
}

/** Creates or edits a sponsor ad of an owner the caller has authorized. */
export async function saveSponsorAdItem(
  db: SupabaseClient,
  actorUserId: string,
  owner: PromotionOwner,
  input: SponsorAdInput,
  max: number,
): Promise<ServiceResult<{ id: string }>> {
  if (!ownsOwnerMediaPath(owner, 'sponsorAds', input.imagePath)) return photoRefusal(owner);

  const { startsAt, endsAt } = promotionWindow({ startsOn: input.startsOn, endsOn: input.endsOn, timeZone: input.timeZone });
  const fields = {
    sponsor_name: input.sponsorName,
    image_path: input.imagePath,
    link_url: input.linkUrl,
    starts_at: startsAt,
    ends_at: endsAt,
    time_zone: input.timeZone,
    ...flagFields(owner, input.showOnLeagueHomes),
  };

  if (input.id) {
    return updatePromotionItem(
      db,
      actorUserId,
      owner,
      'sponsorAds',
      { id: input.id, expectedUpdatedAt: input.expectedUpdatedAt ?? '', imagePath: input.imagePath },
      fields,
      'Sponsor ad not found.',
    );
  }
  return insertPromotionItem(db, actorUserId, owner, 'sponsorAds', fields, max);
}

/** Deletes one of the owner's items and then its photo. */
export async function deletePromotionRow(
  db: SupabaseClient,
  actorUserId: string,
  owner: PromotionOwner,
  kind: PromotionKind,
  id: string,
  notFoundMessage: string,
): Promise<ServiceResult<{ id: string }>> {
  const table = promotionTable(owner, kind);
  const existing = await readOwnItem(db, owner, kind, id);
  if ('error' in existing) return promotionFailed(`delete ${table}`, owner, actorUserId, existing.error);
  if (!existing.row) return serviceError('not_found', notFoundMessage);

  const { error } = await db.from(table).delete().eq('id', id).eq(ownerColumn(owner), owner.id);
  if (error) return promotionFailed(`delete ${table}`, owner, actorUserId, error);

  if (existing.row.image_path) await removePromotionMedia(db, [existing.row.image_path], { owner, actorUserId });
  return serviceOk({ id });
}

/**
 * Moves one of the owner's items up or down. The database function renumbers
 * the list in one transaction under a per-owner, per-kind lock, so concurrent
 * moves never leave two items in one position; at either end it stays put.
 */
export async function movePromotionRow(
  db: SupabaseClient,
  actorUserId: string,
  owner: PromotionOwner,
  kind: PromotionKind,
  id: string,
  direction: 'up' | 'down',
  notFoundMessage: string,
): Promise<ServiceResult<{ id: string }>> {
  const { data, error } = isTeamOwner(owner)
    ? await db.rpc('move_team_sponsor_ad', {
        p_owner_kind: owner.kind,
        p_owner_id: owner.id,
        p_id: id,
        p_direction: direction,
      })
    : owner.kind === 'league'
      ? await db.rpc('move_league_promotion', { p_kind: kind, p_league_id: owner.id, p_id: id, p_direction: direction })
      : await db.rpc('move_organization_promotion', {
          p_kind: kind,
          p_organization_id: owner.id,
          p_id: id,
          p_direction: direction,
        });
  if (error) return promotionFailed(`move ${kind}`, owner, actorUserId, error);
  if (data !== true) return serviceError('not_found', notFoundMessage);
  return serviceOk({ id });
}

/** The owner's display choices and every item, ended ones included, for the admin page. */
export async function readPromotionsAdminView(
  db: SupabaseClient,
  owner: PromotionOwner,
): Promise<{ view: Omit<PromotionsAdminView, 'allowed'> } | { error: unknown }> {
  const flag = owner.kind === 'organization' ? ', show_on_league_homes' : '';
  const teamOwner = isTeamOwner(owner);
  // A team has sponsor ads only: no announcements table to read, and a display
  // that stays hidden until someone turns it on (the column's default).
  const noAnnouncements = Promise.resolve({ data: [] as unknown[], error: null });
  const [ownerRead, announcementRead, adRead] = await Promise.all([
    db
      .from(ownerTable(owner))
      .select(teamOwner ? 'sponsor_ads_display' : 'announcements_display, sponsor_ads_display')
      .eq('id', owner.id)
      .maybeSingle(),
    teamOwner
      ? noAnnouncements
      : db
          .from(promotionTable(owner, 'announcements'))
          .select(`id, title, body, image_path, link_url, ends_at, time_zone, sort_order, updated_at${flag}`)
          .eq(ownerColumn(owner), owner.id)
          .order('sort_order', { ascending: true })
          .order('created_at', { ascending: true }),
    db
      .from(promotionTable(owner, 'sponsorAds'))
      .select(`id, sponsor_name, image_path, link_url, starts_at, ends_at, time_zone, sort_order, updated_at${flag}`)
      .eq(ownerColumn(owner), owner.id)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true }),
  ]);
  const readError = ownerRead.error ?? announcementRead.error ?? adRead.error;
  if (readError) return { error: readError };

  const withFlag = (row: Record<string, unknown>) =>
    owner.kind === 'organization' ? { showOnLeagueHomes: row.show_on_league_homes === true } : {};
  const displays = (ownerRead.data ?? {}) as { announcements_display?: PromotionDisplay; sponsor_ads_display?: PromotionDisplay };
  const announcements = ((announcementRead.data ?? []) as unknown as Array<Record<string, unknown>>).map((row) => ({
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
    ...withFlag(row),
  }));
  const sponsorAds = ((adRead.data ?? []) as unknown as Array<Record<string, unknown>>).map((row) => ({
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
    ...withFlag(row),
  }));

  return {
    view: {
      announcementsDisplay: teamOwner ? 'hidden' : (displays.announcements_display ?? 'constant'),
      sponsorAdsDisplay: displays.sponsor_ads_display ?? (teamOwner ? 'hidden' : 'constant'),
      announcements,
      sponsorAds,
    },
  };
}

/** Writes hidden, constant or slideshow for one kind of the owner's items. */
export async function writePromotionDisplay(
  db: SupabaseClient,
  actorUserId: string,
  owner: PromotionOwner,
  kind: PromotionKind,
  display: PromotionDisplay,
): Promise<ServiceResult<{ kind: PromotionKind; display: PromotionDisplay }>> {
  const column = kind === 'announcements' ? 'announcements_display' : 'sponsor_ads_display';
  const { error } = await db.from(ownerTable(owner)).update({ [column]: display }).eq('id', owner.id);
  if (error) return promotionFailed(`set ${column}`, owner, actorUserId, error);
  return serviceOk({ kind, display });
}
