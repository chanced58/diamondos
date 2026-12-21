import type { SupabaseClient } from '@supabase/supabase-js';
import {
  isPromotionCurrent,
  organizationHomeLayout,
  organizationIdInputSchema,
  saveOrganizationHomeLayoutInputSchema,
  type OrganizationHomeLayout,
  type OrganizationHomeSection,
  type PromotionDisplay,
  type PromotionInstants,
} from '@baseball/shared';
import { reportError } from '@/lib/errors/report-error';
import { loadOpenRegistrationBanner } from '../registration/open-banner';
import { invalidInput, serviceError, serviceOk, type ServiceResult } from '../result';
import { authorizeOrganizationAdmin } from './authorize';
import { listOrganizationHomeLeagues, type OrganizationHomeLeagueSetting } from './organization-home';
import { AUTOMATIC_ORGANIZATION, listOrganizationPromotions, readOrganizationAutoCreated } from './organization-promotions';

/**
 * Where the sections of an organization's home page (/o/:slug) sit, and what
 * its Home page admin screen shows. See OrganizationHome in CLAUDE.md.
 */

/** Whether visitors see a section now, and a few words saying so or why not. */
export interface HomeSectionNote {
  shown: boolean;
  note: string;
}

export interface OrganizationHomeSettings {
  autoCreated: boolean;
  layout: OrganizationHomeLayout;
  leagues: OrganizationHomeLeagueSetting[];
  notes: Record<OrganizationHomeSection, HomeSectionNote>;
}

interface PromotionKindState {
  display: PromotionDisplay;
  items: readonly PromotionInstants[];
}

export interface HomeSectionState {
  registrationOpen: boolean;
  promotionsAllowed: boolean;
  announcements: PromotionKindState;
  sponsorAds: PromotionKindState;
  /** Leagues with a page that the admin hasn't hidden. */
  shownLeagueCount: number;
}

function promotionNote(allowed: boolean, state: PromotionKindState, now: Date): HomeSectionNote {
  if (!allowed) return { shown: false, note: 'Not included in your plan' };
  if (state.display === 'hidden') return { shown: false, note: 'Hidden' };
  const showing = state.items.filter((item) => isPromotionCurrent(item, now)).length;
  if (showing === 0) return { shown: false, note: 'Nothing to show right now' };
  return { shown: true, note: `${showing} showing` };
}

export function homeSectionNotes(state: HomeSectionState, now: Date): Record<OrganizationHomeSection, HomeSectionNote> {
  return {
    register: state.registrationOpen
      ? { shown: true, note: 'Showing' }
      : { shown: false, note: 'Shows while registration is open' },
    announcements: promotionNote(state.promotionsAllowed, state.announcements, now),
    // The Leagues section always shows; with no league it says so to visitors too.
    leagues: {
      shown: true,
      note: state.shownLeagueCount === 0 ? 'No leagues to show yet' : `${state.shownLeagueCount} showing`,
    },
    sponsors: promotionNote(state.promotionsAllowed, state.sponsorAds, now),
  };
}

function failed<T>(step: string, organizationId: string, actorUserId: string, error: unknown): ServiceResult<T> {
  reportError('organization.home', error, { userId: actorUserId, details: { organizationId, step } });
  return serviceError('failed', 'Something went wrong. Please try again.');
}

/** The Home page admin screen: the layout, each section's note and the leagues' switches. */
export async function loadOrganizationHomeSettings(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
  now: Date = new Date(),
): Promise<ServiceResult<OrganizationHomeSettings>> {
  const parsed = organizationIdInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { organizationId } = parsed.data;

  // Both lists check the actor's organization admin seat (or platform admin).
  const [promotions, leagues] = await Promise.all([
    listOrganizationPromotions(db, actorUserId, { organizationId }),
    listOrganizationHomeLeagues(db, actorUserId, { organizationId }),
  ]);
  if (!promotions.ok) return promotions;
  if (!leagues.ok) return leagues;

  const [layoutRead, registration] = await Promise.all([
    db.from('organizations').select('home_layout').eq('id', organizationId).maybeSingle(),
    loadOpenRegistrationBanner(db, organizationId),
  ]);
  if (layoutRead.error) return failed('loadOrganizationHomeSettings', organizationId, actorUserId, layoutRead.error);

  const view = promotions.data;
  return serviceOk({
    autoCreated: view.autoCreated,
    layout: organizationHomeLayout((layoutRead.data as { home_layout?: unknown } | null)?.home_layout),
    leagues: leagues.data.leagues,
    notes: homeSectionNotes(
      {
        registrationOpen: registration !== null,
        promotionsAllowed: view.allowed,
        announcements: {
          display: view.announcementsDisplay,
          items: view.announcements.map((item) => ({ startsAt: null, endsAt: item.endsAt })),
        },
        sponsorAds: { display: view.sponsorAdsDisplay, items: view.sponsorAds },
        shownLeagueCount: leagues.data.leagues.filter((league) => league.setupCompleted && league.slug && !league.hiddenOnHome).length,
      },
      now,
    ),
  });
}

/** Saves where every section sits; the last save wins. */
export async function saveOrganizationHomeLayout(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<{ layout: OrganizationHomeLayout }>> {
  const parsed = saveOrganizationHomeLayoutInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { organizationId, layout } = parsed.data;

  const access = await authorizeOrganizationAdmin(db, actorUserId, organizationId, { allowPlatformAdmin: true });
  if (!access.ok) return access;
  const automatic = await readOrganizationAutoCreated(db, organizationId);
  if ('error' in automatic) return failed('saveOrganizationHomeLayout', organizationId, actorUserId, automatic.error);
  if (automatic.autoCreated) return serviceError('conflict', AUTOMATIC_ORGANIZATION);

  const { error } = await db.from('organizations').update({ home_layout: layout }).eq('id', organizationId);
  if (error) return failed('saveOrganizationHomeLayout', organizationId, actorUserId, error);
  return serviceOk({ layout });
}
