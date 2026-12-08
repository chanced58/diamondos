import type { SupabaseClient } from '@supabase/supabase-js';
import {
  leaguePromotionItemInputSchema,
  leaguePromotionsInputSchema,
  moveLeaguePromotionInputSchema,
  setLeaguePromotionDisplayInputSchema,
  type PromotionDisplay,
  type PromotionKind,
} from '@baseball/shared';
import { leaguePromotionsAllowed } from '@/lib/league-home/promotions';
import { authorizeLeagueStaff, type LeagueStaffAccess } from './authorize';
import { invalidInput, serviceError, serviceOk, type ServiceResult } from '../result';
import { mediaFolder, ownsOwnerMediaPath, type PromotionOwner } from '../promotions/owner';
import {
  PLAN_REQUIRED,
  deletePromotionRow,
  movePromotionRow,
  promotionFailed,
  readPromotionsAdminView,
  writePromotionDisplay,
  type PromotionsAdminView,
} from '../promotions/promotion-core';

/**
 * League announcements and sponsor ads (see LeagueAnnouncement / SponsorAd in
 * CLAUDE.md): the admin and plan gate, the admin list, the display choice, and
 * the delete and move the announcement and sponsor ad services share. League
 * admins and platform admins manage them, only on a plan with league
 * management. The reads and writes live in ../promotions, shared with
 * organization items.
 */

const ADMIN_ONLY = 'Only league admins can manage announcements and sponsor ads.';
export { PLAN_REQUIRED, STALE_EDIT } from '../promotions/promotion-core';
export type { AdminAnnouncement, AdminSponsorAd } from '../promotions/promotion-core';
export { mediaFolder };

export type LeaguePromotionsAdminView = PromotionsAdminView;

export function leagueOwner(leagueId: string): PromotionOwner {
  return { kind: 'league', id: leagueId };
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

/** Whether a photo path is one the upload route made for this league and kind. */
export function ownsMediaPath(leagueId: string, kind: PromotionKind, path: string): boolean {
  return ownsOwnerMediaPath(leagueOwner(leagueId), kind, path);
}

/** Deletes one of the league's items and then its photo. */
export async function deletePromotionItem(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
  kind: PromotionKind,
  notFoundMessage: string,
): Promise<ServiceResult<{ id: string }>> {
  const parsed = leaguePromotionItemInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { leagueId, id } = parsed.data;

  const access = await authorizePromotionWrite(db, actorUserId, leagueId);
  if (!access.ok) return access;
  return deletePromotionRow(db, actorUserId, leagueOwner(leagueId), kind, id, notFoundMessage);
}

/** Moves one of the league's items up or down (see movePromotionRow). */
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
  return movePromotionRow(db, actorUserId, leagueOwner(leagueId), kind, id, direction, notFoundMessage);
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

  const owner = leagueOwner(leagueId);
  const [allowed, read] = await Promise.all([leaguePromotionsAllowed(db, leagueId), readPromotionsAdminView(db, owner)]);
  if ('error' in read) return promotionFailed('listLeaguePromotions', owner, actorUserId, read.error);
  return serviceOk({ allowed, ...read.view });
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
  return writePromotionDisplay(db, actorUserId, leagueOwner(leagueId), kind, display);
}
