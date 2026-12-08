import type { SupabaseClient } from '@supabase/supabase-js';
import {
  MAX_ORGANIZATION_ANNOUNCEMENTS,
  MAX_ORGANIZATION_SPONSOR_ADS,
  moveOrganizationPromotionInputSchema,
  organizationPromotionItemInputSchema,
  organizationPromotionsInputSchema,
  saveOrganizationAnnouncementInputSchema,
  saveOrganizationSponsorAdInputSchema,
  setOrganizationPromotionDisplayInputSchema,
  type PromotionDisplay,
  type PromotionKind,
} from '@baseball/shared';
import { organizationPromotionsAllowed } from '@/lib/league-home/promotions';
import { authorizeOrganizationAdmin, type OrganizationAdminAccess } from './authorize';
import { invalidInput, serviceError, serviceOk, type ServiceResult } from '../result';
import type { PromotionOwner } from '../promotions/owner';
import {
  PLAN_REQUIRED,
  deletePromotionRow,
  movePromotionRow,
  promotionFailed,
  readPromotionsAdminView,
  saveAnnouncementItem,
  saveSponsorAdItem,
  writePromotionDisplay,
  type PromotionsAdminView,
} from '../promotions/promotion-core';

/**
 * Organization announcements and sponsor ads (see OrganizationHome in
 * CLAUDE.md): shown on the organization home page and, when flagged, on its
 * league homes. Organization admins and platform admins manage them, only for
 * a real (not automatic) organization on a plan with league management.
 */

export const AUTOMATIC_ORGANIZATION = 'A home page needs an organization with two or more leagues.';
const ANNOUNCEMENT_NOT_FOUND = 'Announcement not found.';
const SPONSOR_AD_NOT_FOUND = 'Sponsor ad not found.';

export type OrganizationPromotionsAdminView = PromotionsAdminView & { autoCreated: boolean };

function organizationOwner(organizationId: string): PromotionOwner {
  return { kind: 'organization', id: organizationId };
}

/** Whether the organization is a one-league automatic one (no home page). */
export async function readOrganizationAutoCreated(
  db: SupabaseClient,
  organizationId: string,
): Promise<{ autoCreated: boolean } | { error: unknown }> {
  const { data, error } = await db.from('organizations').select('auto_created').eq('id', organizationId).maybeSingle();
  if (error) return { error };
  return { autoCreated: (data as { auto_created?: boolean } | null)?.auto_created === true };
}

/**
 * An organization admin or platform admin of a real organization whose plan
 * includes league management.
 */
export async function authorizeOrganizationPromotionWrite(
  db: SupabaseClient,
  actorUserId: string,
  organizationId: string,
): Promise<ServiceResult<OrganizationAdminAccess>> {
  const access = await authorizeOrganizationAdmin(db, actorUserId, organizationId, { allowPlatformAdmin: true });
  if (!access.ok) return access;
  const owner = organizationOwner(organizationId);
  const automatic = await readOrganizationAutoCreated(db, organizationId);
  if ('error' in automatic) return promotionFailed('authorizeOrganizationPromotionWrite', owner, actorUserId, automatic.error);
  if (automatic.autoCreated) return serviceError('conflict', AUTOMATIC_ORGANIZATION);
  if (!(await organizationPromotionsAllowed(db, organizationId))) return serviceError('forbidden', PLAN_REQUIRED);
  return access;
}

/** The organization's announcements and sponsor ads for the admin page, ended ones included. */
export async function listOrganizationPromotions(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<OrganizationPromotionsAdminView>> {
  const parsed = organizationPromotionsInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { organizationId } = parsed.data;

  const access = await authorizeOrganizationAdmin(db, actorUserId, organizationId, { allowPlatformAdmin: true });
  if (!access.ok) return access;

  const owner = organizationOwner(organizationId);
  const [allowed, automatic, read] = await Promise.all([
    organizationPromotionsAllowed(db, organizationId),
    readOrganizationAutoCreated(db, organizationId),
    readPromotionsAdminView(db, owner),
  ]);
  if ('error' in automatic) return promotionFailed('listOrganizationPromotions', owner, actorUserId, automatic.error);
  if ('error' in read) return promotionFailed('listOrganizationPromotions', owner, actorUserId, read.error);
  return serviceOk({ allowed, autoCreated: automatic.autoCreated, ...read.view });
}

/** Hidden, constant or slideshow, for the organization's announcements or sponsor ads. */
export async function setOrganizationPromotionDisplay(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<{ kind: PromotionKind; display: PromotionDisplay }>> {
  const parsed = setOrganizationPromotionDisplayInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { organizationId, kind, display } = parsed.data;

  const access = await authorizeOrganizationPromotionWrite(db, actorUserId, organizationId);
  if (!access.ok) return access;
  return writePromotionDisplay(db, actorUserId, organizationOwner(organizationId), kind, display);
}

export async function saveOrganizationAnnouncement(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<{ id: string }>> {
  const parsed = saveOrganizationAnnouncementInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { organizationId, ...input } = parsed.data;

  const access = await authorizeOrganizationPromotionWrite(db, actorUserId, organizationId);
  if (!access.ok) return access;
  return saveAnnouncementItem(db, actorUserId, organizationOwner(organizationId), input, MAX_ORGANIZATION_ANNOUNCEMENTS);
}

export async function saveOrganizationSponsorAd(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<{ id: string }>> {
  const parsed = saveOrganizationSponsorAdInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { organizationId, ...input } = parsed.data;

  const access = await authorizeOrganizationPromotionWrite(db, actorUserId, organizationId);
  if (!access.ok) return access;
  return saveSponsorAdItem(db, actorUserId, organizationOwner(organizationId), input, MAX_ORGANIZATION_SPONSOR_ADS);
}

async function deleteOrganizationItem(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
  kind: PromotionKind,
  notFoundMessage: string,
): Promise<ServiceResult<{ id: string }>> {
  const parsed = organizationPromotionItemInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { organizationId, id } = parsed.data;

  const access = await authorizeOrganizationPromotionWrite(db, actorUserId, organizationId);
  if (!access.ok) return access;
  return deletePromotionRow(db, actorUserId, organizationOwner(organizationId), kind, id, notFoundMessage);
}

async function moveOrganizationItem(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
  kind: PromotionKind,
  notFoundMessage: string,
): Promise<ServiceResult<{ id: string }>> {
  const parsed = moveOrganizationPromotionInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { organizationId, id, direction } = parsed.data;

  const access = await authorizeOrganizationPromotionWrite(db, actorUserId, organizationId);
  if (!access.ok) return access;
  return movePromotionRow(db, actorUserId, organizationOwner(organizationId), kind, id, direction, notFoundMessage);
}

export function deleteOrganizationAnnouncement(db: SupabaseClient, actorUserId: string, rawInput: unknown) {
  return deleteOrganizationItem(db, actorUserId, rawInput, 'announcements', ANNOUNCEMENT_NOT_FOUND);
}

export function moveOrganizationAnnouncement(db: SupabaseClient, actorUserId: string, rawInput: unknown) {
  return moveOrganizationItem(db, actorUserId, rawInput, 'announcements', ANNOUNCEMENT_NOT_FOUND);
}

export function deleteOrganizationSponsorAd(db: SupabaseClient, actorUserId: string, rawInput: unknown) {
  return deleteOrganizationItem(db, actorUserId, rawInput, 'sponsorAds', SPONSOR_AD_NOT_FOUND);
}

export function moveOrganizationSponsorAd(db: SupabaseClient, actorUserId: string, rawInput: unknown) {
  return moveOrganizationItem(db, actorUserId, rawInput, 'sponsorAds', SPONSOR_AD_NOT_FOUND);
}
